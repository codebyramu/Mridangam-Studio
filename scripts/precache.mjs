import { readdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
const assets=(await readdir(new URL('../dist/assets/',import.meta.url))).filter(name=>/\.(js|css)$/.test(name)).map(name=>`/assets/${name}`);
const swFile=new URL('../dist/sw.js',import.meta.url);
const sw=await readFile(swFile,'utf8');
if(!sw.includes('/* APP_ASSETS */')||!sw.includes('__BUILD_HASH__'))throw new Error('Missing service worker build markers');
const hash=createHash('sha256').update(assets.join('|')).digest('hex').slice(0,12);
await writeFile(swFile,sw.replace('/* APP_ASSETS */',assets.map(asset=>`, ${JSON.stringify(asset)}`).join('')).replace('__BUILD_HASH__',hash));
