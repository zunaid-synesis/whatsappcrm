// Service worker for the installable app. Deliberately small:
//  - Pages: network first; if offline, show /offline.html.
//  - Build assets (/_next/static, fingerprinted): cache first.
//  - Never caches API responses, auth, media or chat data.
//  - Push: shows new-message notifications; a click opens the chat.
const VERSION = 'v2'
const SHELL = `shell-${VERSION}`
const ASSETS = `assets-${VERSION}`

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(SHELL).then((c) => c.addAll(['/offline.html'])))
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== SHELL && k !== ASSETS).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin) return

  if (req.mode === 'navigate') {
    event.respondWith(fetch(req).catch(() => caches.match('/offline.html')))
    return
  }

  if (url.pathname.startsWith('/_next/static/')) {
    event.respondWith(
      caches.open(ASSETS).then(async (cache) => {
        const hit = await cache.match(req)
        if (hit) return hit
        const res = await fetch(req)
        if (res.ok) cache.put(req, res.clone())
        return res
      }),
    )
  }
})

// ---- Push notifications (Sprint 5) ----
self.addEventListener('push', (event) => {
  let data = {}
  try {
    data = event.data ? event.data.json() : {}
  } catch {
    data = { body: event.data ? event.data.text() : '' }
  }
  const title = typeof data.title === 'string' && data.title ? data.title : 'New message'
  const url = typeof data.url === 'string' && data.url.startsWith('/') ? data.url : '/inbox'
  const tasks = [
    self.registration.showNotification(title, {
      body: typeof data.body === 'string' ? data.body : '',
      tag: typeof data.tag === 'string' ? data.tag : undefined,
      renotify: !!data.renotify && typeof data.tag === 'string',
      icon: '/app-icon/192',
      badge: '/app-icon/192',
      data: { url },
      timestamp: Date.now(),
    }),
  ]
  // App-icon badge (installed app, where supported).
  if (typeof data.badgeCount === 'number' && 'setAppBadge' in self.navigator) {
    tasks.push(
      (data.badgeCount > 0 ? self.navigator.setAppBadge(data.badgeCount) : self.navigator.clearAppBadge()).catch(() => {}),
    )
  }
  event.waitUntil(Promise.all(tasks))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const raw = (event.notification.data && event.notification.data.url) || '/inbox'
  const target = new URL(raw.startsWith('/') ? raw : '/inbox', self.location.origin).href
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (list) => {
      const same = list.filter((c) => new URL(c.url).origin === self.location.origin)
      const client = same.find((c) => c.focused) || same[0]
      if (client) {
        await client.focus()
        if ('navigate' in client) {
          try {
            await client.navigate(target)
            return
          } catch {}
        }
        client.postMessage({ type: 'open-url', url: target })
        return
      }
      await self.clients.openWindow(target)
    }),
  )
})

// The browser rotated this device's push keys: register the new ones.
self.addEventListener('pushsubscriptionchange', (event) => {
  const opts = event.oldSubscription && event.oldSubscription.options
  if (!opts) return
  event.waitUntil(
    self.registration.pushManager.subscribe(opts).then((sub) =>
      fetch('/api/push/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ subscription: sub.toJSON() }),
      }),
    ).catch(() => {}),
  )
})
