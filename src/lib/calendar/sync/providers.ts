import { randomUUID } from 'node:crypto'
import type { ExternalBusyItem } from './ical'

/**
 * Google Calendar and Microsoft Graph (Outlook / 365): sign-in, busy
 * times, and writing bookings as events. Plain fetch, no SDKs.
 * Each person connects their own account; the workspace owner registers
 * one OAuth app per provider (see docs/calendar-integrations.md).
 */

export type OAuthProvider = 'google' | 'microsoft'

interface AppCreds {
  clientId: string
  clientSecret: string
}

export function providerCreds(p: OAuthProvider): AppCreds | null {
  const id = (p === 'google' ? process.env.GOOGLE_CALENDAR_CLIENT_ID : process.env.MICROSOFT_CALENDAR_CLIENT_ID)?.trim()
  const secret = (p === 'google' ? process.env.GOOGLE_CALENDAR_CLIENT_SECRET : process.env.MICROSOFT_CALENDAR_CLIENT_SECRET)?.trim()
  return id && secret ? { clientId: id, clientSecret: secret } : null
}

const MS_TENANT = () => process.env.MICROSOFT_CALENDAR_TENANT?.trim() || 'common'
const AUTH = {
  google: 'https://accounts.google.com/o/oauth2/v2/auth',
  microsoft: () => `https://login.microsoftonline.com/${MS_TENANT()}/oauth2/v2.0/authorize`,
}
const TOKEN = {
  google: 'https://oauth2.googleapis.com/token',
  microsoft: () => `https://login.microsoftonline.com/${MS_TENANT()}/oauth2/v2.0/token`,
}
const SCOPES = {
  google: 'openid email https://www.googleapis.com/auth/calendar.events',
  microsoft: 'openid email offline_access User.Read Calendars.ReadWrite',
}

export function authorizeUrl(p: OAuthProvider, state: string, redirectUri: string): string {
  const creds = providerCreds(p)
  if (!creds) throw new Error('Not configured')
  const q = new URLSearchParams({
    client_id: creds.clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: SCOPES[p],
    state,
  })
  if (p === 'google') {
    q.set('access_type', 'offline')
    q.set('prompt', 'consent')
    q.set('include_granted_scopes', 'true')
  } else {
    q.set('response_mode', 'query')
    q.set('prompt', 'select_account')
  }
  return `${p === 'google' ? AUTH.google : AUTH.microsoft()}?${q.toString()}`
}

export interface TokenSet {
  accessToken: string
  refreshToken: string | null
  expiresAt: number
  email: string | null
}

async function call(url: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), init.timeoutMs ?? 10_000)
  try {
    return await fetch(url, { ...init, signal: controller.signal })
  } finally {
    clearTimeout(timer)
  }
}

async function errorText(res: Response): Promise<string> {
  const body = (await res.json().catch(() => null)) as { error?: unknown; error_description?: string } | null
  const e = body?.error
  const msg =
    body?.error_description ||
    (typeof e === 'string' ? e : (e as { message?: string } | undefined)?.message) ||
    res.statusText
  return `${res.status} ${String(msg).slice(0, 300)}`
}

/** The `email` claim of an id_token (we just received it from the provider over TLS). */
function emailFromIdToken(idToken: unknown): string | null {
  if (typeof idToken !== 'string') return null
  try {
    const payload = JSON.parse(Buffer.from(idToken.split('.')[1] ?? '', 'base64url').toString('utf8')) as Record<string, unknown>
    const e = payload.email ?? payload.preferred_username ?? payload.upn
    return typeof e === 'string' ? e.slice(0, 320) : null
  } catch {
    return null
  }
}

async function tokenRequest(p: OAuthProvider, params: Record<string, string>): Promise<TokenSet> {
  const creds = providerCreds(p)
  if (!creds) throw new Error('Not configured')
  const res = await call(p === 'google' ? TOKEN.google : TOKEN.microsoft(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: creds.clientId, client_secret: creds.clientSecret, ...params }),
  })
  if (!res.ok) throw new Error(`Sign-in failed: ${await errorText(res)}`)
  const j = (await res.json()) as { access_token: string; refresh_token?: string; expires_in?: number; id_token?: string; scope?: string }
  return {
    accessToken: j.access_token,
    refreshToken: j.refresh_token ?? null,
    expiresAt: Date.now() + (j.expires_in ?? 3600) * 1000,
    email: emailFromIdToken(j.id_token),
  }
}

export const exchangeCode = (p: OAuthProvider, code: string, redirectUri: string) =>
  tokenRequest(p, { grant_type: 'authorization_code', code, redirect_uri: redirectUri, ...(p === 'microsoft' ? { scope: SCOPES.microsoft } : {}) })

export const refreshTokens = (p: OAuthProvider, refreshToken: string) =>
  tokenRequest(p, { grant_type: 'refresh_token', refresh_token: refreshToken, ...(p === 'microsoft' ? { scope: SCOPES.microsoft } : {}) })

/** Best effort: tell Google to forget the grant on disconnect. */
export async function revokeGoogle(token: string): Promise<void> {
  await call(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(token)}`, { method: 'POST', timeoutMs: 5000 }).catch(() => null)
}

const auth = (token: string) => ({ Authorization: `Bearer ${token}` })

// ---------- busy times ----------

export async function listBusy(p: OAuthProvider, token: string, fromMs: number, toMs: number): Promise<ExternalBusyItem[]> {
  const out: ExternalBusyItem[] = []
  if (p === 'google') {
    let pageToken: string | undefined
    for (let page = 0; page < 10; page++) {
      const q = new URLSearchParams({
        timeMin: new Date(fromMs).toISOString(),
        timeMax: new Date(toMs).toISOString(),
        singleEvents: 'true',
        orderBy: 'startTime',
        maxResults: '250',
        fields: 'nextPageToken,items(id,recurringEventId,summary,status,transparency,start,end)',
      })
      if (pageToken) q.set('pageToken', pageToken)
      const res = await call(`https://www.googleapis.com/calendar/v3/calendars/primary/events?${q}`, { headers: auth(token) })
      if (!res.ok) throw new Error(`Google: ${await errorText(res)}`)
      const j = (await res.json()) as {
        nextPageToken?: string
        items?: {
          id: string
          summary?: string
          status?: string
          transparency?: string
          start?: { dateTime?: string; date?: string }
          end?: { dateTime?: string; date?: string }
        }[]
      }
      for (const e of j.items ?? []) {
        if (e.status === 'cancelled' || e.transparency === 'transparent') continue
        // All-day events don't block (same rule as iCal links).
        if (!e.start?.dateTime || !e.end?.dateTime) continue
        out.push({ start: Date.parse(e.start.dateTime), end: Date.parse(e.end.dateTime), title: e.summary?.slice(0, 300) ?? null, externalId: e.id })
      }
      if (!j.nextPageToken) break
      pageToken = j.nextPageToken
    }
    return out
  }
  let url: string | null =
    `https://graph.microsoft.com/v1.0/me/calendarView?startDateTime=${encodeURIComponent(new Date(fromMs).toISOString())}` +
    `&endDateTime=${encodeURIComponent(new Date(toMs).toISOString())}&$select=id,subject,start,end,showAs,isCancelled,isAllDay&$top=500`
  for (let page = 0; page < 10 && url; page++) {
    const res = await call(url, { headers: { ...auth(token), Prefer: 'outlook.timezone="UTC"' } })
    if (!res.ok) throw new Error(`Microsoft: ${await errorText(res)}`)
    const j = (await res.json()) as {
      '@odata.nextLink'?: string
      value?: { id: string; subject?: string; showAs?: string; isCancelled?: boolean; isAllDay?: boolean; start: { dateTime: string }; end: { dateTime: string } }[]
    }
    for (const e of j.value ?? []) {
      if (e.isCancelled || e.isAllDay || e.showAs === 'free' || e.showAs === 'workingElsewhere') continue
      out.push({ start: Date.parse(`${e.start.dateTime}Z`), end: Date.parse(`${e.end.dateTime}Z`), title: e.subject?.slice(0, 300) ?? null, externalId: e.id })
    }
    url = j['@odata.nextLink'] ?? null
  }
  return out
}

// ---------- events ----------

export interface EventInput {
  title: string
  description: string
  startsAt: string
  endsAt: string
  guestEmail: string | null
  guestName: string | null
  /** Fixed link to use when no Meet / Teams link can be made. */
  location: string | null
  /** Ask for a Meet / Teams link. */
  online: boolean
}

export interface EventResult {
  eventId: string
  joinUrl: string | null
}

export async function createEvent(p: OAuthProvider, token: string, e: EventInput): Promise<EventResult> {
  if (p === 'google') {
    const body: Record<string, unknown> = {
      summary: e.title,
      description: e.description,
      start: { dateTime: e.startsAt },
      end: { dateTime: e.endsAt },
      attendees: e.guestEmail ? [{ email: e.guestEmail, displayName: e.guestName ?? undefined }] : [],
      location: e.location ?? undefined,
      reminders: { useDefault: true },
    }
    if (e.online) body.conferenceData = { createRequest: { requestId: randomUUID(), conferenceSolutionKey: { type: 'hangoutsMeet' } } }
    const res = await call(
      'https://www.googleapis.com/calendar/v3/calendars/primary/events?conferenceDataVersion=1&sendUpdates=all',
      { method: 'POST', headers: { ...auth(token), 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
    )
    if (!res.ok) throw new Error(`Google: ${await errorText(res)}`)
    const j = (await res.json()) as { id: string; hangoutLink?: string }
    return { eventId: j.id, joinUrl: j.hangoutLink ?? null }
  }
  const make = async (online: boolean) =>
    call('https://graph.microsoft.com/v1.0/me/events', {
      method: 'POST',
      headers: { ...auth(token), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        subject: e.title,
        body: { contentType: 'text', content: e.description },
        start: { dateTime: e.startsAt.replace(/Z$|[+-]\d\d:\d\d$/, ''), timeZone: 'UTC' },
        end: { dateTime: e.endsAt.replace(/Z$|[+-]\d\d:\d\d$/, ''), timeZone: 'UTC' },
        attendees: e.guestEmail ? [{ emailAddress: { address: e.guestEmail, name: e.guestName ?? e.guestEmail }, type: 'required' }] : [],
        location: e.location ? { displayName: e.location } : undefined,
        ...(online ? { isOnlineMeeting: true, onlineMeetingProvider: 'teamsForBusiness' } : {}),
      }),
    })
  let res = await make(e.online)
  // Personal Microsoft accounts can't make Teams meetings: retry without.
  if (!res.ok && e.online && res.status === 400) res = await make(false)
  if (!res.ok) throw new Error(`Microsoft: ${await errorText(res)}`)
  const j = (await res.json()) as { id: string; onlineMeeting?: { joinUrl?: string } | null }
  return { eventId: j.id, joinUrl: j.onlineMeeting?.joinUrl ?? null }
}

export async function updateEventTimes(p: OAuthProvider, token: string, eventId: string, startsAt: string, endsAt: string): Promise<void> {
  const res =
    p === 'google'
      ? await call(
          `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(eventId)}?sendUpdates=all`,
          {
            method: 'PATCH',
            headers: { ...auth(token), 'Content-Type': 'application/json' },
            body: JSON.stringify({ start: { dateTime: startsAt }, end: { dateTime: endsAt } }),
          },
        )
      : await call(`https://graph.microsoft.com/v1.0/me/events/${encodeURIComponent(eventId)}`, {
          method: 'PATCH',
          headers: { ...auth(token), 'Content-Type': 'application/json' },
          body: JSON.stringify({
            start: { dateTime: startsAt.replace(/Z$|[+-]\d\d:\d\d$/, ''), timeZone: 'UTC' },
            end: { dateTime: endsAt.replace(/Z$|[+-]\d\d:\d\d$/, ''), timeZone: 'UTC' },
          }),
        })
  if (!res.ok && res.status !== 404 && res.status !== 410) throw new Error(`${p}: ${await errorText(res)}`)
}

export async function deleteEvent(p: OAuthProvider, token: string, eventId: string): Promise<void> {
  const res =
    p === 'google'
      ? await call(`https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(eventId)}?sendUpdates=all`, {
          method: 'DELETE',
          headers: auth(token),
        })
      : await call(`https://graph.microsoft.com/v1.0/me/events/${encodeURIComponent(eventId)}/cancel`, {
          method: 'POST',
          headers: { ...auth(token), 'Content-Type': 'application/json' },
          body: JSON.stringify({ comment: 'This meeting was cancelled.' }),
        })
  // Outlook: an event without attendees can't be "cancelled"; delete it.
  if (p === 'microsoft' && res.status === 400) {
    const del = await call(`https://graph.microsoft.com/v1.0/me/events/${encodeURIComponent(eventId)}`, { method: 'DELETE', headers: auth(token) })
    if (!del.ok && del.status !== 404) throw new Error(`microsoft: ${await errorText(del)}`)
    return
  }
  if (!res.ok && res.status !== 404 && res.status !== 410) throw new Error(`${p}: ${await errorText(res)}`)
}

/** Our event as it stands in the calendar now ('gone' if deleted). */
export async function getEvent(
  p: OAuthProvider,
  token: string,
  eventId: string,
): Promise<{ state: 'gone' } | { state: 'ok'; startsAt: string; endsAt: string }> {
  const res =
    p === 'google'
      ? await call(
          `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(eventId)}?fields=status,start,end`,
          { headers: auth(token) },
        )
      : await call(`https://graph.microsoft.com/v1.0/me/events/${encodeURIComponent(eventId)}?$select=start,end,isCancelled`, {
          headers: { ...auth(token), Prefer: 'outlook.timezone="UTC"' },
        })
  if (res.status === 404 || res.status === 410) return { state: 'gone' }
  if (!res.ok) throw new Error(`${p}: ${await errorText(res)}`)
  if (p === 'google') {
    const j = (await res.json()) as { status?: string; start?: { dateTime?: string }; end?: { dateTime?: string } }
    if (j.status === 'cancelled' || !j.start?.dateTime || !j.end?.dateTime) return { state: 'gone' }
    return { state: 'ok', startsAt: new Date(j.start.dateTime).toISOString(), endsAt: new Date(j.end.dateTime).toISOString() }
  }
  const j = (await res.json()) as { isCancelled?: boolean; start: { dateTime: string }; end: { dateTime: string } }
  if (j.isCancelled) return { state: 'gone' }
  return { state: 'ok', startsAt: new Date(`${j.start.dateTime}Z`).toISOString(), endsAt: new Date(`${j.end.dateTime}Z`).toISOString() }
}
