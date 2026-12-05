import { buildPushPayload, type PushSubscription } from '@block65/webcrypto-web-push';
import type { D1Database, ScheduledController } from '@cloudflare/workers-types';

interface Env {
  DB: D1Database;
  ASSETS: { fetch(request: Request): Promise<Response> };
  ADMIN_TOKEN: string;
  APP_ORIGIN?: string;
  VAPID_SUBJECT: string;
  VAPID_PUBLIC_KEY: string;
  VAPID_PRIVATE_KEY: string;
}
interface Reminder { id: string; dueAt: number; kind: 'attendance' | 'after-class' | 'fee'; step?: number; total?: number; }
interface ReminderState { reminders: string; version: number; }
interface Device { subscription: string; last_test_at: number; }

const json = (value: unknown, status = 200, headers: HeadersInit = {}) => new Response(JSON.stringify(value), {
  status,
  headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options':'nosniff', ...headers },
});
const allowedOrigin = (request: Request, env: Env) => env.APP_ORIGIN || new URL(request.url).origin;
const cors = (request: Request, env: Env): HeadersInit => request.headers.get('origin') === allowedOrigin(request, env) ? {
  'access-control-allow-origin': allowedOrigin(request, env),
  'access-control-allow-headers': 'authorization, content-type',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  vary: 'Origin',
} : {};
function constantTimeEqual(left: string, right: string) {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let i = 0; i < left.length; i++) difference |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return difference === 0;
}
const authorized = (request: Request, env: Env) => Boolean(env.ADMIN_TOKEN && constantTimeEqual(request.headers.get('authorization') || '', `Bearer ${env.ADMIN_TOKEN}`));
const allowedPushHost = (hostname: string) =>
  hostname.endsWith('.push.apple.com') ||
  hostname === 'fcm.googleapis.com' ||
  hostname === 'android.googleapis.com' ||
  hostname.endsWith('.googleapis.com') ||
  hostname.endsWith('.push.services.mozilla.com') ||
  hostname.endsWith('.notify.windows.com') ||
  hostname.endsWith('.push.samsung.com') ||
  hostname.endsWith('.push.opera.com');

function subscriptionError(value: unknown): string | null {
  if (!value || typeof value !== 'object') return 'Invalid push subscription';
  const subscription = value as PushSubscription;
  try {
    const endpoint = new URL(subscription.endpoint);
    if (endpoint.protocol !== 'https:' || endpoint.href.length >= 2048) return 'Invalid push endpoint URL';
    if (!allowedPushHost(endpoint.hostname)) return `Unsupported push host: ${endpoint.hostname}`;
    if (typeof subscription.keys?.p256dh !== 'string' || subscription.keys.p256dh.length >= 256) return 'Missing push p256dh key';
    if (typeof subscription.keys?.auth !== 'string' || subscription.keys.auth.length >= 128) return 'Missing push auth key';
    return null;
  } catch {
    return 'Invalid push subscription';
  }
}
async function readBody(request: Request) {
  const body = await request.text();
  if (body.length > 500_000) throw new Error('Request too large');
  return JSON.parse(body) as unknown;
}
function validReminder(value: unknown): value is Reminder {
  const reminder = value as Reminder;
  return Boolean(reminder && typeof reminder.id === 'string' && reminder.id.length > 0 && reminder.id.length <= 160 &&
    Number.isFinite(reminder.dueAt) && reminder.dueAt > Date.now() - 86_400_000 && reminder.dueAt < Date.now() + 45 * 86_400_000 &&
    (reminder.kind === 'attendance' || reminder.kind === 'after-class' || reminder.kind === 'fee') &&
    (reminder.step === undefined || (Number.isInteger(reminder.step) && reminder.step >= 1 && reminder.step <= 5000)) &&
    (reminder.total === undefined || (Number.isInteger(reminder.total) && reminder.total >= 1 && reminder.total <= 5000)));
}
async function sendGeneric(subscription: PushSubscription, env: Env, kind: 'attendance' | 'after-class' | 'fee' | 'test', testMessage?: string, step?: number, total?: number) {
  const start = performance.now();
  const payloadBody =
    kind === 'test' && testMessage ? { kind, message: testMessage } :
    step ? { kind, step, ...(total ? { total } : {}) } :
    { kind };
  const payload = await buildPushPayload(
    { data: JSON.stringify(payloadBody), options: { ttl: kind === 'fee' ? 86400 : 1800, urgency: kind === 'fee' ? 'normal' : 'high' } },
    subscription,
    { subject: env.VAPID_SUBJECT, publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY },
  );
  const cryptoWallMs = performance.now() - start;
  const response = await fetch(subscription.endpoint, payload);
  return { status: response.status, ok: response.ok, cryptoWallMs };
}
async function restoreClaim(env: Env, oldReminders: Reminder[], claimVersion: number) {
  await env.DB.prepare('UPDATE reminder_state SET reminders=?, version=version+1 WHERE id=1 AND version=?')
    .bind(JSON.stringify(oldReminders), claimVersion).run();
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const path = new URL(request.url).pathname;
    if (!path.startsWith('/api/')) {
      const asset = await env.ASSETS.fetch(request);
      const headers = new Headers(asset.headers);
      headers.set('x-content-type-options','nosniff');
      headers.set('referrer-policy','no-referrer');
      headers.set('content-security-policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'");
      return new Response(asset.body,{status:asset.status,statusText:asset.statusText,headers});
    }
    const headers = cors(request, env);
    const origin = request.headers.get('origin');
    if (origin && origin !== allowedOrigin(request, env)) return json({ error: 'Forbidden origin' }, 403);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    if (path === '/api/config' && request.method === 'GET') return json({ publicKey: env.VAPID_PUBLIC_KEY }, 200, headers);
    if (!authorized(request, env)) return json({ error: 'Unauthorized' }, 401, headers);

    if (path === '/api/subscribe' && request.method === 'POST') {
      let subscription: unknown;
      try { subscription = await readBody(request); } catch { return json({ error: 'Invalid request' }, 400, headers); }
      const subErr = subscriptionError(subscription);
      if (subErr) return json({ error: subErr }, 400, headers);
      await env.DB.prepare('INSERT INTO devices(id,subscription,updated_at,last_test_at) VALUES(1,?,?,0) ON CONFLICT(id) DO UPDATE SET subscription=excluded.subscription,updated_at=excluded.updated_at')
        .bind(JSON.stringify(subscription), Date.now()).run();
      return json({ ok: true }, 200, headers);
    }

    if (path === '/api/sync' && request.method === 'POST') {
      let body: unknown;
      try { body = await readBody(request); } catch { return json({ error: 'Invalid request' }, 400, headers); }
      if (!body || typeof body !== 'object') return json({ error: 'Invalid reminder data' }, 400, headers);
      const { reminders, cancelledIds = [] } = body as { reminders?: unknown; cancelledIds?: unknown };
      if (!Array.isArray(reminders) || reminders.length > 3000 || !reminders.every(validReminder) ||
        !Array.isArray(cancelledIds) || cancelledIds.length > 3000 || cancelledIds.some(value => typeof value !== 'string' || value.length > 160))
        return json({ error: 'Invalid reminder data' }, 400, headers);
      const cancelled = new Set(cancelledIds as string[]);
      const unique = new Map<string, Reminder>();
      for (const reminder of reminders as Reminder[]) if (!cancelled.has(reminder.id)) unique.set(reminder.id, reminder);
      await env.DB.prepare('INSERT INTO reminder_state(id,reminders,version) VALUES(1,?,1) ON CONFLICT(id) DO UPDATE SET reminders=excluded.reminders,version=reminder_state.version+1')
        .bind(JSON.stringify([...unique.values()])).run();
      return json({ ok: true, count: unique.size, cancelled: cancelled.size }, 200, headers);
    }

    if (path === '/api/test-notification' && request.method === 'POST') {
      let testMessage: string | undefined;
      try {
        const raw = await request.text();
        if (raw.length > 0 && raw.length <= 512) {
          const parsed = JSON.parse(raw) as { message?: unknown };
          if (typeof parsed?.message === 'string' && parsed.message.trim().length > 0 && parsed.message.trim().length <= 160) {
            testMessage = parsed.message.trim();
          }
        }
      } catch {
        // Optional body; ignore empty/non-JSON body for backwards compatibility.
      }
      const device = await env.DB.prepare('SELECT subscription,last_test_at FROM devices WHERE id=1').first<Device>();
      if (!device) return json({ error: 'Enable notifications on the owner device first' }, 409, headers);
      if (Date.now() - device.last_test_at < 60_000) return json({ error: 'Wait one minute before another test' }, 429, headers);
      const claim = await env.DB.prepare('UPDATE devices SET last_test_at=? WHERE id=1 AND last_test_at=?')
        .bind(Date.now(), device.last_test_at).run();
      if (claim.meta.changes !== 1) return json({ error: 'Another test notification is in progress' }, 429, headers);
      try {
        const sent = await sendGeneric(JSON.parse(device.subscription) as PushSubscription, env, 'test', testMessage);
        if (sent.status === 404 || sent.status === 410) {
          await env.DB.prepare('DELETE FROM devices WHERE id=1').run();
          return json({ error: 'Push subscription expired. Enable notifications again.' }, 410, headers);
        }
        if (!sent.ok) return json({ error: `Push service returned ${sent.status}` }, 502, headers);
        return json({ ok: true, cryptoWallMs: sent.cryptoWallMs }, 200, headers);
      } catch { return json({ error: 'Could not send test push' }, 502, headers); }
    }
    return json({ error: 'Not found' }, 404, headers);
  },

  async scheduled(_event: ScheduledController, env: Env): Promise<void> {
    const state = await env.DB.prepare('SELECT reminders,version FROM reminder_state WHERE id=1').first<ReminderState>();
    if (!state) return;
    const reminders = JSON.parse(state.reminders) as Reminder[];
    const now = Date.now();
    const due = reminders.filter(reminder => reminder.dueAt <= now);
    if (!due.length) return;
    const device = await env.DB.prepare('SELECT subscription,last_test_at FROM devices WHERE id=1').first<Device>();
    if (!device) return;

    // Claim before sending. A second Cron invocation cannot send the same batch.
    const claim = await env.DB.prepare('UPDATE reminder_state SET reminders=?,version=version+1 WHERE id=1 AND version=?')
      .bind(JSON.stringify(reminders.filter(reminder => reminder.dueAt > now)), state.version).run();
    if (claim.meta.changes !== 1) return;
    const claimedVersion = state.version + 1;
    try {
      const latest = due.slice().sort((a, b) => a.dueAt - b.dueAt).at(-1);
      const kind = due.some(reminder => reminder.kind === 'after-class') ? 'after-class' : due.some(reminder => reminder.kind === 'attendance') ? 'attendance' : 'fee';
      const sent = await sendGeneric(JSON.parse(device.subscription) as PushSubscription, env, kind, undefined, latest?.step, latest?.total);
      if (sent.status === 404 || sent.status === 410) {
        await env.DB.prepare('DELETE FROM devices WHERE id=1').run();
        return;
      }
      if (!sent.ok) throw new Error(`Push service returned ${sent.status}`);
    } catch (error) {
      await restoreClaim(env, reminders, claimedVersion);
      throw error;
    }
  },
};
