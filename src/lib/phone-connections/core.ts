// Softphone connection per person — pure helpers, no I/O.

export interface ConnectionStatus {
  user_id: string
  connected: boolean
  enabled: boolean
  provider: string | null
  external_user_id: string | null
  /** Last characters of the key, e.g. "…a1b2"; the key itself never leaves the server. */
  key_hint: string | null
  has_secret: boolean
  updated_at: string | null
  updated_by: string | null
  last_event_at: string | null
}

export interface ConnectionRow {
  id: string
  user_id: string
  provider: string | null
  external_user_id: string | null
  api_key_enc: string | null
  api_key_hint: string | null
  api_secret_enc: string | null
  enabled: boolean
  updated_at: string
  updated_by: string | null
  last_event_at: string | null
}

export const CONNECTION_COLUMNS = 'id, user_id, provider, external_user_id, api_key_enc, api_key_hint, api_secret_enc, enabled, updated_at, updated_by, last_event_at'

export function statusOf(userId: string, row: ConnectionRow | null): ConnectionStatus {
  return {
    user_id: userId,
    connected: !!row && row.enabled && !!(row.api_key_enc || row.external_user_id),
    enabled: row?.enabled ?? false,
    provider: row?.provider ?? null,
    external_user_id: row?.external_user_id ?? null,
    key_hint: row?.api_key_hint ? `…${row.api_key_hint}` : null,
    has_secret: !!row?.api_secret_enc,
    updated_at: row?.updated_at ?? null,
    updated_by: row?.updated_by ?? null,
    last_event_at: row?.last_event_at ?? null,
  }
}

export const EXTERNAL_ID = /^[A-Za-z0-9_.@+*#:-]{1,128}$/

export interface ConnectionInput {
  provider?: string | null
  external_user_id?: string | null
  /** undefined = keep, null = remove, string = replace. */
  api_key?: string | null
  api_secret?: string | null
  enabled?: boolean
}

/** Validate a save. Keys are only replaced or removed, never read back. */
export function cleanConnectionInput(body: Record<string, unknown> | null): { input: ConnectionInput } | { error: string } {
  if (!body || typeof body !== 'object') return { error: 'Invalid request.' }
  const out: ConnectionInput = {}
  if ('provider' in body) {
    const p = body.provider
    if (p === null || p === '') out.provider = null
    else if (typeof p === 'string' && p.trim().length <= 40) out.provider = p.trim()
    else return { error: 'Phone system name: up to 40 characters.' }
  }
  if ('external_user_id' in body) {
    const v = body.external_user_id
    if (v === null || v === '') out.external_user_id = null
    else if (typeof v === 'string' && EXTERNAL_ID.test(v.trim())) out.external_user_id = v.trim()
    else return { error: 'User id / extension: up to 128 letters, digits or _.@+*#:-' }
  }
  for (const key of ['api_key', 'api_secret'] as const) {
    if (!(key in body)) continue
    const v = body[key]
    if (v === null) out[key] = null
    else if (typeof v === 'string') {
      const s = v.trim()
      if (!s) continue // blank box = keep what is saved
      if (s.length > 2000 || /\s/.test(s)) return { error: key === 'api_key' ? 'That API key does not look right.' : 'That API secret does not look right.' }
      out[key] = s
    } else return { error: 'Invalid request.' }
  }
  if ('enabled' in body) {
    if (typeof body.enabled !== 'boolean') return { error: 'enabled must be true or false.' }
    out.enabled = body.enabled
  }
  return { input: out }
}

export function keyHint(key: string): string {
  return key.slice(-4)
}

// ------------------------------------------------------------------ call events

export const PHONE_EVENTS = ['call.started', 'call.answered', 'call.ended', 'call.recording'] as const
export type PhoneEventKind = (typeof PHONE_EVENTS)[number]

export interface PhoneEvent {
  event: PhoneEventKind
  call_id: string
  /** The agent's user id / extension on the phone system. */
  agent: string | null
  /** The CRM call id, when the call was started from the CRM. */
  crm_call_id: string | null
  direction: 'outbound' | 'inbound' | null
  /** The customer's number. */
  number: string | null
  started_at: string | null
  answered_at: string | null
  ended_at: string | null
  duration_seconds: number | null
  recording_url: string | null
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const time = (v: unknown): string | null => {
  if (typeof v === 'number' && Number.isFinite(v)) return new Date(v > 1e12 ? v : v * 1000).toISOString()
  if (typeof v === 'string' && Number.isFinite(Date.parse(v))) return new Date(v).toISOString()
  return null
}

/** Read a call event from the phone system (unknown fields ignored). */
export function cleanPhoneEvent(body: unknown): { event: PhoneEvent } | { error: string } {
  if (!body || typeof body !== 'object') return { error: 'Invalid JSON body.' }
  const b = body as Record<string, unknown>
  if (!PHONE_EVENTS.includes(b.event as PhoneEventKind)) return { error: `event must be one of ${PHONE_EVENTS.join(', ')}.` }
  const callId = typeof b.call_id === 'string' || typeof b.call_id === 'number' ? String(b.call_id).trim() : ''
  if (!callId || callId.length > 200) return { error: 'call_id is required (the phone system\'s id for the call).' }
  const agentRaw = b.agent && typeof b.agent === 'object' ? (b.agent as Record<string, unknown>) : null
  const agentVal = agentRaw ? (agentRaw.user_id ?? agentRaw.extension) : b.agent
  const agent = typeof agentVal === 'string' || typeof agentVal === 'number' ? String(agentVal).trim() : ''
  const crm = typeof b.crm_call_id === 'string' && UUID.test(b.crm_call_id) ? b.crm_call_id : null
  if (!agent && !crm) return { error: 'agent (user id or extension) is required.' }
  if (agent && !EXTERNAL_ID.test(agent)) return { error: 'agent must be the user id or extension set in the CRM.' }
  const dur = typeof b.duration_seconds === 'number' && Number.isFinite(b.duration_seconds) ? Math.round(b.duration_seconds) : null
  const rec = typeof b.recording_url === 'string' && /^https:\/\/\S{1,1990}$/.test(b.recording_url.trim()) ? b.recording_url.trim() : null
  if (b.recording_url !== undefined && b.recording_url !== null && !rec) return { error: 'recording_url must be an https link.' }
  const number = typeof b.number === 'string' ? b.number.trim().slice(0, 40) || null : null
  return {
    event: {
      event: b.event as PhoneEventKind,
      call_id: callId,
      agent: agent || null,
      crm_call_id: crm,
      direction: b.direction === 'inbound' ? 'inbound' : b.direction === 'outbound' ? 'outbound' : null,
      number,
      started_at: time(b.started_at),
      answered_at: time(b.answered_at),
      ended_at: time(b.ended_at),
      duration_seconds: dur !== null && dur >= 0 && dur <= 86400 ? dur : null,
      recording_url: rec,
    },
  }
}

/** The call columns an event fills in (only what it carries). */
export function callPatchFromEvent(e: PhoneEvent): Record<string, unknown> {
  const patch: Record<string, unknown> = { external_call_id: e.call_id }
  if (e.direction) patch.direction = e.direction
  if (e.answered_at || e.event === 'call.answered') patch.answered_at = e.answered_at ?? new Date().toISOString()
  if (e.ended_at || e.event === 'call.ended') patch.ended_at = e.ended_at ?? new Date().toISOString()
  if (e.duration_seconds !== null) patch.duration_seconds = e.duration_seconds
  if (e.recording_url) patch.recording_url = e.recording_url
  return patch
}
