'use client';

import { apiFetch } from './api-client';

/**
 * Push notifications on this device: alerts that reach the phone even when the app is closed. The server sends one
 * for every new notification to the devices of the people it is for (see src/lib/server/push-sender.ts).
 */
const PUBLIC_KEY = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || '';

export type PushSupport = 'supported' | 'needs-home-screen' | 'unsupported';

export function pushSupport(): PushSupport {
  if (typeof window === 'undefined' || !PUBLIC_KEY) return 'unsupported';
  const hasApis = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  // iPhone and iPad allow push only for an app added to the home screen
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent);
  const standalone = window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
  if (ios && !standalone) return 'needs-home-screen';
  return hasApis ? 'supported' : 'unsupported';
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const base64 = (base64url + '='.repeat((4 - (base64url.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

async function registration(): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator)) return null;
  return (await navigator.serviceWorker.getRegistration('/')) ?? (await navigator.serviceWorker.register('/sw.js'));
}

/** Whether this device is already receiving push alerts. */
export async function isPushOn(): Promise<boolean> {
  if (pushSupport() !== 'supported' || Notification.permission !== 'granted') return false;
  const reg = await registration();
  return Boolean(await reg?.pushManager.getSubscription());
}

export type PushResult = { ok: true } | { ok: false; message: string };

/** Asks permission, subscribes this device and registers it for the signed-in user. Call from a tap. */
export async function turnPushOn(): Promise<PushResult> {
  const support = pushSupport();
  if (support === 'needs-home-screen') {
    return { ok: false, message: 'On iPhone, add the app to your Home Screen first (Share, then Add to Home Screen), open it from there, and turn alerts on again.' };
  }
  if (support === 'unsupported') return { ok: false, message: 'This browser cannot receive push alerts.' };
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    return { ok: false, message: 'Alerts are blocked for this site. Allow notifications in the browser settings, then try again.' };
  }
  try {
    const reg = await registration();
    if (!reg) return { ok: false, message: 'This browser cannot receive push alerts.' };
    await navigator.serviceWorker.ready;
    const subscription =
      (await reg.pushManager.getSubscription()) ??
      (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(PUBLIC_KEY) }));
    const res = await apiFetch('/api/notifications/push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'subscribe', subscription: subscription.toJSON() }),
    });
    return res.ok ? { ok: true } : { ok: false, message: 'Could not turn alerts on. Check the connection and try again.' };
  } catch {
    return { ok: false, message: 'Could not turn alerts on. Check the connection and try again.' };
  }
}

/** Stops push alerts on this device (on logout, so the next person on a shared phone does not get them). */
export async function turnPushOffHere(): Promise<void> {
  try {
    if (pushSupport() !== 'supported') return;
    const reg = await navigator.serviceWorker.getRegistration('/');
    const subscription = await reg?.pushManager.getSubscription();
    if (!subscription) return;
    await apiFetch('/api/notifications/push', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint: subscription.endpoint }),
      keepalive: true,
      signal: AbortSignal.timeout(5000),
    }).catch(() => undefined);
    await subscription.unsubscribe();
  } catch {
    // Logout carries on regardless
  }
}
