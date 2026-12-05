import { reminderTimes, type Data } from './model';

const baseUrl = () => location.origin;

async function readError(response: Response, fallback: string) {
  const result = (await response.json().catch(() => null)) as { error?: string } | null;
  return result?.error ? `${fallback} (${response.status}: ${result.error})` : `${fallback} (${response.status})`;
}

export async function syncPush(data: Data): Promise<{ count: number; cancelledIds: string[] }> {
  const pushToken = data.settings.pushToken.trim();
  if (!pushToken) throw new Error('Enter the private access token in Settings');
  const reminders = reminderTimes(data);
  const cancelledIds = data.pendingCancellations || [];
  const payload = JSON.stringify({ reminders, cancelledIds });
  const postSync = () =>
    fetch(`${baseUrl()}/api/sync`, {
      method: 'POST',
      keepalive: true,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${pushToken}` },
      body: payload,
    });
  let response: Response;
  try {
    response = await postSync();
  } catch {
    await new Promise(resolve => setTimeout(resolve, 600));
    response = await postSync();
  }
  if (!response.ok) throw new Error(await readError(response, 'Push sync failed'));
  return { count: reminders.length, cancelledIds };
}

export async function enablePush(data: Data) {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    throw new Error('This browser does not support web push. On iPhone, add this app to the Home Screen first.');
  }
  const pushToken = data.settings.pushToken.trim();
  if (!pushToken) throw new Error('Enter the private access token first');
  const permission = Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission;
  if (permission !== 'granted') throw new Error('Notification permission was not granted');
  const configResponse = await fetch(`${baseUrl()}/api/config`);
  if (!configResponse.ok) throw new Error('Could not reach the push service');
  const { publicKey } = (await configResponse.json()) as { publicKey: string };
  const registration = await Promise.race([
    navigator.serviceWorker.ready,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Service worker timed out. Refresh once and try again.')), 10000)),
  ]);
  const existing = await registration.pushManager.getSubscription();
  if (existing) await existing.unsubscribe();
  const subscription = await Promise.race([
    registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: base64UrlToBytes(publicKey) as BufferSource,
    }),
    new Promise<never>((_, reject) =>
      setTimeout(
        () => reject(new Error('Push registration failed or was blocked by this browser. Use Android Chrome or iPhone Home Screen Safari (not Brave/Linux Chromium without Google push).')),
        12000,
      ),
    ),
  ]);
  const response = await fetch(`${baseUrl()}/api/subscribe`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${pushToken}` },
    body: JSON.stringify(subscription),
  });
  if (!response.ok) throw new Error(await readError(response, 'Subscription failed'));
}

export async function testPush(data: Data) {
  const pushToken = data.settings.pushToken.trim();
  if (!pushToken) throw new Error('Enter the private access token first');
  const response = await fetch(`${baseUrl()}/api/test-notification`, {
    method: 'POST',
    headers: { authorization: `Bearer ${pushToken}` },
  });
  const result = (await response.json().catch(() => ({ error: 'Could not read server response' }))) as {
    error?: string;
    cryptoWallMs?: number;
  };
  if (!response.ok) throw new Error(result.error || `Test notification failed (${response.status})`);
  return result.cryptoWallMs;
}

function base64UrlToBytes(value: string) {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(value.length / 4) * 4, '=');
  return Uint8Array.from(atob(base64), c => c.charCodeAt(0));
}
