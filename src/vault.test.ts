import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { describe, expect, it } from 'vitest';
import { emptyData } from './model';
import { clearVault, createVault, exportVault, migrateLegacy, openVault, restoreVault, saveVault } from './vault';

const source=(value:Uint8Array):BufferSource=>value as BufferSource;
const base64=(value:Uint8Array)=>{let raw='';for(let i=0;i<value.length;i+=8192)raw+=String.fromCharCode(...value.subarray(i,i+8192));return btoa(raw);};
describe('passwordless encrypted vault',()=>{
  it('opens without a password and restores large encrypted backups only with the recovery key',async()=>{
    const data=emptyData();data.students.push({id:'s1',name:'Private Student',phone:'',country:'India',bank:1,fee:1000,currency:'INR',frequency:'monthly',joined:'2026-12-01',active:true,notes:'x'.repeat(200000)});
    const created=await createVault(data);await saveVault(data,created.key);
    const opened=await openVault();expect(opened && opened!=='legacy' && opened.data.students[0].name).toBe('Private Student');
    const backup=await exportVault(data);expect(backup.json).not.toContain('Private Student');
    await expect(restoreVault(backup.json,btoa('x'.repeat(32)))).rejects.toThrow();
    const tampered=JSON.parse(backup.json) as {ciphertext:string};const altered=Uint8Array.from(atob(tampered.ciphertext),c=>c.charCodeAt(0));altered[0]^=1;tampered.ciphertext=base64(altered);
    await expect(restoreVault(JSON.stringify(tampered),backup.recoveryKey)).rejects.toThrow();
    const restored=await restoreVault(backup.json,backup.recoveryKey);
    expect(restored.data.students[0].name).toBe('Private Student');expect(restored.data.students[0].notes).toHaveLength(200000);
    await clearVault();
    expect(await openVault()).toBeNull();
  });
  it('migrates an old passphrase vault once without losing its records',async()=>{
    const data=emptyData();data.students.push({id:'old',name:'Old Student',phone:'',country:'India',bank:3,fee:1200,currency:'INR',frequency:'monthly',joined:'2026-01-01',active:true,notes:''});
    const salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12));
    const material=await crypto.subtle.importKey('raw',source(new TextEncoder().encode('legacy secret')),'PBKDF2',false,['deriveKey']);
    const key=await crypto.subtle.deriveKey({name:'PBKDF2',salt:source(salt),iterations:310000,hash:'SHA-256'},material,{name:'AES-GCM',length:256},false,['encrypt']);
    const ciphertext=await crypto.subtle.encrypt({name:'AES-GCM',iv:source(iv)},key,source(new TextEncoder().encode(JSON.stringify(data))));
    const db=new Dexie('mridangam-vault');db.version(1).stores({records:''});db.version(2).stores({records:'',deviceKeys:''});
    await db.table('records').put({format:'mridangam-v1',salt:base64(salt),iv:base64(iv),ciphertext:base64(new Uint8Array(ciphertext))},'main');
    expect(await openVault()).toBe('legacy');
    await expect(migrateLegacy('wrong')).rejects.toThrow();
    expect(await openVault()).toBe('legacy');
    const migrated=await migrateLegacy('legacy secret');
    expect(migrated.data.students[0].name).toBe('Old Student');
    const reopened=await openVault();expect(reopened && reopened!=='legacy' && reopened.data.students[0].bank).toBe(3);
    await db.close();
  });
});
