import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { buildPushPayload } from '@block65/webcrypto-web-push';

const toPublic = key => {
  const jwk = key.export({ format: 'jwk' });
  return Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]).toString('base64url');
};
const vapidPair = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const browserPair = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const vapid = {
  subject: 'mailto:bench@example.com',
  publicKey: toPublic(vapidPair.publicKey),
  privateKey: vapidPair.privateKey.export({ format: 'jwk' }).d,
};
const subscription = {
  endpoint: 'https://web.push.apple.com/fake-benchmark-endpoint',
  expirationTime: null,
  keys: { p256dh: toPublic(browserPair.publicKey), auth: randomBytes(16).toString('base64url') },
};
const sample = async () => {
  const cpu = process.cpuUsage(), start = performance.now();
  await buildPushPayload({ data: JSON.stringify({ kind: 'after-class' }), options: { ttl: 1800, urgency: 'high' } }, subscription, vapid);
  const elapsed = process.cpuUsage(cpu);
  return { cpuMs: (elapsed.user + elapsed.system) / 1000, wallMs: performance.now() - start };
};
for (let i = 0; i < 10; i++) await sample();
const results = [];
for (let i = 0; i < 100; i++) results.push(await sample());
const percentile = (key, p) => [...results].sort((a, b) => a[key] - b[key])[Math.ceil(results.length * p) - 1][key];
const cpuP95 = percentile('cpuMs', .95);
console.log(JSON.stringify({
  note: 'Local Node.js process benchmark; Cloudflare CPU accounting must be verified after an approved deployment.',
  samples: results.length,
  cpuMs: { median: percentile('cpuMs', .5), p95: cpuP95, max: percentile('cpuMs', 1) },
  wallMs: { median: percentile('wallMs', .5), p95: percentile('wallMs', .95), max: percentile('wallMs', 1) },
  cloudflareFreeCronCpuLimitMs: 10,
  passesLocalGate: cpuP95 < 10,
}, null, 2));
if (cpuP95 >= 10) process.exitCode = 1;
