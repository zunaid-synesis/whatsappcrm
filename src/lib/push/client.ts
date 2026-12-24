/**
 * Browser side of Web Push: turn this device on or off and find out
 * where it stands. Every function guards for SSR and old browsers.
 */

/** localStorage flag: this device gets real push, so the in-tab
 *  notifications stay quiet instead of showing a second copy. */
export const PUSH_DEVICE_STORAGE_KEY = 'wacrm:push-device'

export type PushSupport =
  | 'supported'
  /** iPhone/iPad in a Safari tab: needs Add to Home Screen first. */
  | 'ios-needs-install'
  | 'unsupported'

export function isIosDevice(): boolean {
  if (typeof navigator === 'undefined') return false
  return /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
}

export function isStandalone(): boolean {
  if (typeof window === 'undefined') return false
  return window.matchMedia?.('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
}

export function getPushSupport(): PushSupport {
  if (typeof window === 'undefined') return 'unsupported'
  const hasApis = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
  if (isIosDevice() && !isStandalone()) return 'ios-needs-install'
  return hasApis ? 'supported' : 'unsupported'
}

function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4)
  const raw = atob((base64 + padding).replace(/-/g, '+').replace(/_/g, '/'))
  const out = new Uint8Array(new ArrayBuffer(raw.length))
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

async function getRegistration(): Promise<ServiceWorkerRegistration> {
  const existing = await navigator.serviceWorker.getRegistration('/')
  if (existing) return existing
  return navigator.serviceWorker.register('/sw.js', { scope: '/' })
}

export async function getCurrentSubscription(): Promise<PushSubscription | null> {
  if (getPushSupport() !== 'supported') return null
  const reg = await navigator.serviceWorker.getRegistration('/')
  return (await reg?.pushManager.getSubscription()) ?? null
}

/** SHA-256 hex of an endpoint, matching /api/push/devices. */
export async function endpointFingerprint(endpoint: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(endpoint))
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('')
}

function setDeviceFlag(on: boolean) {
  try {
    if (on) localStorage.setItem(PUSH_DEVICE_STORAGE_KEY, '1')
    else localStorage.removeItem(PUSH_DEVICE_STORAGE_KEY)
  } catch {
    // Private mode: the in-tab notifications may double up; harmless.
  }
}

export function isPushDevice(): boolean {
  try {
    return localStorage.getItem(PUSH_DEVICE_STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

export class PushSetupError extends Error {
  constructor(public code: 'denied' | 'not-configured' | 'unsupported' | 'server', message?: string) {
    super(message ?? code)
  }
}

async function readError(res: Response): Promise<string> {
  const body = (await res.json().catch(() => null)) as { error?: string } | null
  return body?.error ?? `Request failed (${res.status})`
}

/** Ask permission, subscribe, and save the subscription on the server. */
export async function enablePush(): Promise<void> {
  if (getPushSupport() !== 'supported') throw new PushSetupError('unsupported')

  const keyRes = await fetch('/api/push/subscribe')
  if (!keyRes.ok) throw new PushSetupError('server', await readError(keyRes))
  const { configured, publicKey } = (await keyRes.json()) as { configured: boolean; publicKey: string | null }
  if (!configured || !publicKey) throw new PushSetupError('not-configured')

  const permission = await Notification.requestPermission()
  if (permission !== 'granted') throw new PushSetupError('denied')

  const reg = await getRegistration()
  await navigator.serviceWorker.ready
  let sub = await reg.pushManager.getSubscription()
  // A subscription made with a different server key can't be reused.
  const wanted = urlBase64ToUint8Array(publicKey)
  const currentKey = sub?.options.applicationServerKey
  if (sub && currentKey) {
    const a = new Uint8Array(currentKey)
    if (a.length !== wanted.length || a.some((v, i) => v !== wanted[i])) {
      await sub.unsubscribe()
      sub = null
    }
  }
  if (!sub) {
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: wanted })
  }

  const res = await fetch('/api/push/subscribe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ subscription: sub.toJSON() }),
  })
  if (!res.ok) throw new PushSetupError('server', await readError(res))
  setDeviceFlag(true)
}

/** Remove this device on the server and unsubscribe the browser. */
export async function disablePush(): Promise<void> {
  const sub = await getCurrentSubscription()
  if (sub) {
    await fetch('/api/push/subscribe', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint: sub.endpoint }),
    }).catch(() => {})
    await sub.unsubscribe().catch(() => false)
  }
  setDeviceFlag(false)
}
