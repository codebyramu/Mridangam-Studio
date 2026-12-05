import { readFile } from 'node:fs/promises';

let contents;
try { contents = await readFile(new URL('../.prod.vars', import.meta.url), 'utf8'); }
catch { throw new Error('Create the ignored .prod.vars file from .prod.vars.example before deployment.'); }
const values = Object.fromEntries(contents.split(/\r?\n/).filter(line => line && !line.startsWith('#')).map(line => {
  const index = line.indexOf('=');
  return [line.slice(0, index).trim(), line.slice(index + 1).trim()];
}));
const required = ['ADMIN_TOKEN', 'VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT'];
for (const key of required) if (!values[key] || values[key].includes('replace-with')) throw new Error(`${key} is missing or still a placeholder.`);
if (!/^[A-Za-z0-9_-]{40,}$/.test(values.ADMIN_TOKEN)) throw new Error('ADMIN_TOKEN must be a high-entropy generated token.');
if (!/^[A-Za-z0-9_-]{80,}$/.test(values.VAPID_PUBLIC_KEY)) throw new Error('Invalid VAPID_PUBLIC_KEY.');
if (!/^[A-Za-z0-9_-]{40,}$/.test(values.VAPID_PRIVATE_KEY)) throw new Error('Invalid VAPID_PRIVATE_KEY.');
if (!/^(mailto:|https:\/\/)/.test(values.VAPID_SUBJECT)) throw new Error('VAPID_SUBJECT must be a contact URI.');
console.log('Production secret file format validated.');
