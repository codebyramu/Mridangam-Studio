import { generateKeyPairSync, randomBytes, type KeyObject } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import backend from './src';

class FakeDb {
  reminders: { reminders: string; version: number } | null = null;
  subscription: { subscription: string; last_test_at: number } | null = null;
  prepare(sql: string) {
    let args: unknown[] = [];
    const db = this;
    return {
      bind(...values: unknown[]) { args = values; return this; },
      async first() {
        if (sql.includes('FROM reminder_state')) return db.reminders;
        if (sql.includes('FROM devices')) return db.subscription;
        return null;
      },
      async run() {
        if (sql.startsWith('INSERT INTO reminder_state')) {
          db.reminders = { reminders: String(args[0]), version: (db.reminders?.version || 0) + 1 };
          return { meta: { changes: 1 } };
        }
        if (sql.startsWith('UPDATE reminder_state')) {
          const current = db.reminders;
          if (current && current.version === args[1]) {
            db.reminders = { reminders: String(args[0]), version: current.version + 1 };
            return { meta: { changes: 1 } };
          }
          return { meta: { changes: 0 } };
        }
        if (sql.startsWith('UPDATE devices SET last_test_at')) {
          if (!db.subscription || db.subscription.last_test_at !== args[1]) return { meta: { changes: 0 } };
          db.subscription.last_test_at = Number(args[0]);
        }
        if (sql.startsWith('DELETE FROM devices')) db.subscription = null;
        return { meta: { changes: 1 } };
      },
    };
  }
}
const env = (db: FakeDb) => ({
  DB: db,
  ASSETS: { fetch: async () => new Response('asset') },
  ADMIN_TOKEN: 'test-secret',
  APP_ORIGIN: 'https://example.workers.dev',
  VAPID_SUBJECT: 'mailto:test@example.com',
  VAPID_PUBLIC_KEY: 'public',
  VAPID_PRIVATE_KEY: 'private',
}) as unknown as Parameters<typeof backend.fetch>[1];
const request = (path: string, body: unknown, token = 'test-secret') => new Request(`https://example.workers.dev${path}`, {
  method: 'POST',
  headers: { origin: 'https://example.workers.dev', authorization: `Bearer ${token}`, 'content-type': 'application/json' },
  body: JSON.stringify(body),
});
function publicKey(key: KeyObject) {
  const jwk = key.export({ format: 'jwk' });
  return Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x!, 'base64url'), Buffer.from(jwk.y!, 'base64url')]).toString('base64url');
}
function pushFixture(db: FakeDb) {
  const vapid = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const browser = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  db.subscription = { subscription: JSON.stringify({ endpoint: 'https://web.push.apple.com/test', expirationTime: null, keys: { p256dh: publicKey(browser.publicKey), auth: randomBytes(16).toString('base64url') } }), last_test_at: 0 };
  return Object.assign(env(db), { VAPID_PUBLIC_KEY: publicKey(vapid.publicKey), VAPID_PRIVATE_KEY: vapid.privateKey.export({ format: 'jwk' }).d });
}

afterEach(() => vi.unstubAllGlobals());
describe('private reminder API', () => {
  it('rejects an unauthenticated sync', async () => {
    const db = new FakeDb();
    const response = await backend.fetch(request('/api/sync', { reminders: [] }, 'wrong'), env(db));
    expect(response.status).toBe(401);
    expect(db.reminders).toBeNull();
  });
  it('applies queued cancellation IDs and never stores extra student data', async () => {
    const db = new FakeDb(), dueAt = Date.now() + 60_000;
    const response = await backend.fetch(request('/api/sync', { reminders: [{ id: 'opaque-1', dueAt, kind: 'attendance' }], cancelledIds: ['opaque-1'], studentNames: ['Should not be stored'] }), env(db));
    expect(response.status).toBe(200);
    expect(db.reminders?.reminders).toBe('[]');
  });
  it('requires a registered device for a test notification', async () => {
    expect((await backend.fetch(request('/api/test-notification', {}), env(new FakeDb()))).status).toBe(409);
  });
  it('claims a due batch before sending so a second Cron does not duplicate it', async () => {
    const db = new FakeDb();
    db.reminders = { reminders: JSON.stringify([{ id: 'opaque-1', dueAt: Date.now() - 1000, kind: 'attendance' }]), version: 1 };
    const fixture = pushFixture(db), pushFetch = vi.fn(async () => new Response(null, { status: 201 }));
    vi.stubGlobal('fetch', pushFetch);
    await backend.scheduled({} as never, fixture);
    await backend.scheduled({} as never, fixture);
    expect(pushFetch).toHaveBeenCalledTimes(1);
    expect(db.reminders?.reminders).toBe('[]');
  });
  it('restores a due reminder after a temporary push failure, then sends it once', async () => {
    const db = new FakeDb();
    db.reminders = { reminders: JSON.stringify([{ id: 'opaque-retry', dueAt: Date.now() - 1000, kind: 'after-class' }]), version: 1 };
    const fixture = pushFixture(db), pushFetch = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(new Response(null, { status: 201 }));
    vi.stubGlobal('fetch', pushFetch);
    await expect(backend.scheduled({} as never, fixture)).rejects.toThrow();
    expect(db.reminders?.reminders).toContain('opaque-retry');
    await backend.scheduled({} as never, fixture);
    expect(db.reminders?.reminders).toBe('[]');
    expect(pushFetch).toHaveBeenCalledTimes(2);
  });
  it('removes an expired subscription instead of repeatedly sending to it', async () => {
    const db = new FakeDb();
    db.reminders = { reminders: JSON.stringify([{ id: 'opaque-expired', dueAt: Date.now() - 1000, kind: 'attendance' }]), version: 1 };
    const fixture = pushFixture(db), pushFetch = vi.fn(async () => new Response(null, { status: 410 }));
    vi.stubGlobal('fetch', pushFetch);
    await backend.scheduled({} as never, fixture);
    await backend.scheduled({} as never, fixture);
    expect(db.subscription).toBeNull();
    expect(pushFetch).toHaveBeenCalledTimes(1);
  });
  it('accepts an after-class reminder and serves the app with security headers', async () => {
    const db = new FakeDb();
    const dueAt = Date.now() + 60_000;
    const response = await backend.fetch(request('/api/sync', { reminders: [{ id: 'opaque-after', dueAt, kind: 'after-class' }] }), env(db));
    expect(response.status).toBe(200);
    expect(db.reminders?.reminders).toContain('after-class');
    const asset = await backend.fetch(new Request('https://example.workers.dev/'), env(db));
    expect(asset.headers.get('content-security-policy')).toContain("script-src 'self'");
  });
  it('sends an authenticated generic test push and throttles repeats', async () => {
    const db = new FakeDb(), fixture = pushFixture(db), pushFetch = vi.fn(async () => new Response(null, { status: 201 }));
    vi.stubGlobal('fetch', pushFetch);
    const first = await backend.fetch(request('/api/test-notification', {}), fixture);
    expect(first.status).toBe(200);
    expect((await first.json()).cryptoWallMs).toBeTypeOf('number');
    expect((await backend.fetch(request('/api/test-notification', {}), fixture)).status).toBe(429);
    expect(pushFetch).toHaveBeenCalledTimes(1);
  });
  it('accepts up to 3000 reminders with step/total and sends high urgency for after-class alerts', async () => {
    const db = new FakeDb(), dueAt = Date.now() + 60_000;
    const reminders = Array.from({ length: 2400 }, (_, i) => ({ id: `r-${i}`, dueAt: dueAt + i * 1000, kind: 'after-class', step: i + 1, total: 2400 }));
    const sync = await backend.fetch(request('/api/sync', { reminders }), env(db));
    expect(sync.status).toBe(200);
    db.reminders = { reminders: JSON.stringify([{ id: 'due-now', dueAt: Date.now() - 1000, kind: 'after-class', step: 3, total: 10 }]), version: 1 };
    const fixture = pushFixture(db), pushFetch = vi.fn(async () => new Response(null, { status: 201 }));
    vi.stubGlobal('fetch', pushFetch);
    await backend.scheduled({} as never, fixture);
    const [, init] = pushFetch.mock.calls[0] as unknown as [string, { headers: Record<string, string> }];
    expect(init.headers.urgency).toBe('high');
  });
});
