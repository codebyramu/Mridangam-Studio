import Dexie from 'dexie';
import type { Data } from './model';

type LegacyEnvelope = { format:'mridangam-v1'; salt:string; iv:string; ciphertext:string };
type DeviceEnvelope = { format:'mridangam-device-v2'; iv:string; ciphertext:string };
type BackupEnvelope = { format:'mridangam-backup-v2'; iv:string; ciphertext:string };
const encoder=new TextEncoder(),decoder=new TextDecoder();
const bytes=(value:string)=>Uint8Array.from(atob(value),c=>c.charCodeAt(0));
const base64=(value:Uint8Array)=>{let result='';for(let i=0;i<value.length;i+=8192)result+=String.fromCharCode(...value.subarray(i,i+8192));return btoa(result);};
const source=(value:Uint8Array):BufferSource=>value as BufferSource;
const db=new Dexie('mridangam-vault');
db.version(1).stores({records:''});
db.version(2).stores({records:'',deviceKeys:''});
const records=db.table<LegacyEnvelope|DeviceEnvelope,string>('records');
const keys=db.table<CryptoKey,string>('deviceKeys');
const read=()=>records.get('main');
const makeKey=()=>crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']) as Promise<CryptoKey>;
async function encrypt(data:Data,key:CryptoKey,format:DeviceEnvelope['format']|BackupEnvelope['format']):Promise<DeviceEnvelope|BackupEnvelope>{
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const ciphertext=await crypto.subtle.encrypt({name:'AES-GCM',iv:source(iv)},key,source(encoder.encode(JSON.stringify(data))));
  return {format,iv:base64(iv),ciphertext:base64(new Uint8Array(ciphertext))};
}
async function decrypt(envelope:{iv:string;ciphertext:string},key:CryptoKey):Promise<Data>{
  const raw=await crypto.subtle.decrypt({name:'AES-GCM',iv:source(bytes(envelope.iv))},key,source(bytes(envelope.ciphertext)));
  const data=JSON.parse(decoder.decode(raw)) as Data;
  if(data.version!==1||!Array.isArray(data.students)||!Array.isArray(data.classes)||!Array.isArray(data.payments)||!data.settings)throw new Error('Invalid vault data');
  return data;
}
export const hasVault=async()=>Boolean(await read());
export async function openVault():Promise<{data:Data;key:CryptoKey}|null|'legacy'>{
  const envelope=await read();if(!envelope)return null;
  if(envelope.format==='mridangam-v1')return 'legacy';
  const key=await keys.get('main');if(!key)throw new Error('Device encryption key is missing. Restore a backup.');
  return {data:await decrypt(envelope,key),key};
}
export async function createVault(data:Data){
  if(await read())throw new Error('A studio already exists on this device');
  const key=await makeKey(),envelope=await encrypt(data,key,'mridangam-device-v2') as DeviceEnvelope;
  await db.transaction('rw',records,keys,async()=>{await keys.put(key,'main');await records.put(envelope,'main');});
  return {data,key};
}
export async function saveVault(data:Data,key:CryptoKey){await records.put(await encrypt(data,key,'mridangam-device-v2') as DeviceEnvelope,'main');}
export async function clearVault(){await db.transaction('rw',records,keys,async()=>{await records.clear();await keys.clear();});}
export async function migrateLegacy(passphrase:string){
  const envelope=await read();if(!envelope||envelope.format!=='mridangam-v1')throw new Error('No older vault found');
  const material=await crypto.subtle.importKey('raw',source(encoder.encode(passphrase)),'PBKDF2',false,['deriveKey']);
  const legacyKey=await crypto.subtle.deriveKey({name:'PBKDF2',salt:source(bytes(envelope.salt)),iterations:310000,hash:'SHA-256'},material,{name:'AES-GCM',length:256},false,['decrypt']);
  const data=await decrypt(envelope,legacyKey),key=await makeKey(),deviceEnvelope=await encrypt(data,key,'mridangam-device-v2') as DeviceEnvelope;
  await db.transaction('rw',records,keys,async()=>{await keys.put(key,'main');await records.put(deviceEnvelope,'main');});
  return {data,key};
}
export async function exportVault(data:Data){
  const recovery=crypto.getRandomValues(new Uint8Array(32));
  const key=await crypto.subtle.importKey('raw',source(recovery),{name:'AES-GCM'},false,['encrypt']);
  return {json:JSON.stringify(await encrypt(data,key,'mridangam-backup-v2'),null,2),recoveryKey:base64(recovery)};
}
export async function restoreVault(json:string,recoveryKey:string){
  const envelope=JSON.parse(json) as BackupEnvelope;
  if(envelope?.format!=='mridangam-backup-v2'||!envelope.iv||!envelope.ciphertext)throw new Error('Invalid backup file');
  const recovery=bytes(recoveryKey.trim());if(recovery.length!==32)throw new Error('Invalid recovery key');
  const backupKey=await crypto.subtle.importKey('raw',source(recovery),{name:'AES-GCM'},false,['decrypt']);
  const data=await decrypt(envelope,backupKey),key=await makeKey(),deviceEnvelope=await encrypt(data,key,'mridangam-device-v2') as DeviceEnvelope;
  await db.transaction('rw',records,keys,async()=>{await keys.put(key,'main');await records.put(deviceEnvelope,'main');});
  return {data,key};
}
