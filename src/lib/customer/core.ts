/**
 * One customer view: the pieces shared by the chat panel, the contact page
 * and the lead drawer. Pure (no database, no React).
 */

export type NoteSource = 'chat' | 'lead' | 'call'

export interface CustomerNote {
  id: string
  contact_id: string
  user_id: string
  note_text: string
  pinned: boolean
  source: NoteSource
  lead_id: string | null
  created_at: string
  updated_at: string | null
}

export const NOTE_COLUMNS = 'id, contact_id, user_id, note_text, pinned, source, lead_id, created_at, updated_at'
export const MAX_NOTE = 5000

export function cleanNoteText(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const t = v.trim()
  return t && t.length <= MAX_NOTE ? t : null
}

/** Pinned first, then newest. */
export function sortNotes<T extends Pick<CustomerNote, 'pinned' | 'created_at'>>(notes: T[]): T[] {
  return [...notes].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.created_at.localeCompare(a.created_at))
}

// ---------------------------------------------------------------- timeline

export type TimelineKind = 'messages' | 'call' | 'note' | 'stage' | 'lead' | 'meeting' | 'deal' | 'email'

export interface TimelineItem {
  id: string
  kind: TimelineKind
  at: string
  /** Short line, already in plain words (no translation needed for data). */
  title: string
  body: string | null
  user_id: string | null
  /** For 'messages': the conversation to open. For 'lead'/'stage': the lead. */
  link: { conversation_id?: string; lead_id?: string; meeting_id?: string } | null
  /** Numbers for the client to phrase: messages in/out, channel. */
  meta?: Record<string, string | number | boolean | null>
}

export interface MessageRow {
  id: string
  conversation_id: string
  sender_type: string
  content_type: string
  content_text: string | null
  created_at: string
}

/**
 * Messages are grouped per conversation per day, so a busy chat is one
 * line ("12 messages · last: …") instead of hundreds.
 */
export function messageGroups(rows: MessageRow[], channels: Map<string, string>, tz: string): TimelineItem[] {
  const groups = new Map<string, { rows: MessageRow[]; day: string; conv: string }>()
  for (const r of rows) {
    const day = dayIn(r.created_at, tz)
    const key = `${r.conversation_id}|${day}`
    const g = groups.get(key) ?? { rows: [], day, conv: r.conversation_id }
    g.rows.push(r)
    groups.set(key, g)
  }
  const out: TimelineItem[] = []
  for (const [key, g] of groups) {
    const sorted = [...g.rows].sort((a, b) => a.created_at.localeCompare(b.created_at))
    const last = sorted[sorted.length - 1]
    const inbound = sorted.filter((r) => r.sender_type === 'customer').length
    out.push({
      id: `m:${key}`,
      kind: 'messages',
      at: last.created_at,
      title: '',
      body: preview(last),
      user_id: null,
      link: { conversation_id: g.conv },
      meta: { count: sorted.length, inbound, outbound: sorted.length - inbound, channel: channels.get(g.conv) ?? 'whatsapp', from_customer: last.sender_type === 'customer' },
    })
  }
  return out
}

export function preview(m: Pick<MessageRow, 'content_type' | 'content_text'>): string {
  const t = (m.content_text ?? '').replace(/\s+/g, ' ').trim()
  if (t) return t.length > 140 ? `${t.slice(0, 139)}…` : t
  return `[${m.content_type}]`
}

export function dayIn(iso: string, tz: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso))
  } catch {
    return iso.slice(0, 10)
  }
}

export function sortTimeline(items: TimelineItem[], limit = 200): TimelineItem[] {
  return [...items].sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit)
}

// ---------------------------------------------------------------- briefing

export interface BriefingFacts {
  name: string
  company: string | null
  phone: string | null
  email: string | null
  tags: string[]
  lead: null | {
    stage: string
    source: string
    source_detail: string | null
    owner: string | null
    follow_up_at: string | null
    value: string | null
    answers: Record<string, string>
    created_at: string
  }
  notes: { at: string; text: string; pinned: boolean }[]
  calls: { at: string; outcome: string | null; note: string | null }[]
  meetings: { at: string; title: string; status: string }[]
  deals: { title: string; value: string; stage: string | null; status: string | null }[]
  /** Newest last. */
  messages: { at: string; from: 'customer' | 'us'; text: string }[]
  /** CC10: the lead's app activity, as "label: value" lines. */
  app?: string[]
}

/** One app activity value as text for AI prompts; null when there is none. */
export function appActivityText(label: string, kind: string, v: { value_bool: boolean | null; value_num: number | null; value_time: string | null; value_text: string | null } | null): string | null {
  if (!v) return null
  if (kind === 'happened') return v.value_bool === null ? null : `${label}: ${v.value_bool ? 'yes' : 'no'}${v.value_time ? ` (first ${v.value_time.slice(0, 10)})` : ''}`
  if (kind === 'count') return v.value_num === null ? null : `${label}: ${v.value_num}`
  if (kind === 'first_time' || kind === 'last_time') return v.value_time ? `${label}: ${v.value_time.slice(0, 16).replace('T', ' ')}` : null
  return v.value_text ? `${label}: ${v.value_text.slice(0, 200)}` : null
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

/** The prompt for the "What we know" briefing. Facts only; the model writes. */
export function buildBriefingPrompt(f: BriefingFacts, language: string, now: Date): { system: string; user: string } {
  const lines: string[] = []
  lines.push(`Customer: ${f.name}${f.company ? ` (${f.company})` : ''}`)
  if (f.tags.length) lines.push(`Tags: ${f.tags.join(', ')}`)
  if (f.lead) {
    const l = f.lead
    lines.push(`Lead: stage "${l.stage}", from ${l.source}${l.source_detail ? ` / ${l.source_detail}` : ''}, added ${l.created_at.slice(0, 10)}`)
    if (l.owner) lines.push(`Lead owner: ${l.owner}`)
    if (l.value) lines.push(`Lead value: ${l.value}`)
    if (l.follow_up_at) lines.push(`Next follow-up: ${l.follow_up_at}`)
    const ans = Object.entries(l.answers).slice(0, 15)
    if (ans.length) lines.push(`Form answers:\n${ans.map(([k, v]) => `- ${clip(k, 80)}: ${clip(v, 200)}`).join('\n')}`)
  }
  if (f.app?.length) lines.push(`App activity:\n${f.app.slice(0, 20).map((a) => `- ${a}`).join('\n')}`)
  if (f.deals.length) lines.push(`Deals:\n${f.deals.map((d) => `- ${d.title}: ${d.value}${d.stage ? `, ${d.stage}` : ''}${d.status ? `, ${d.status}` : ''}`).join('\n')}`)
  if (f.notes.length) lines.push(`Team notes (newest first):\n${f.notes.slice(0, 15).map((n) => `- ${n.at.slice(0, 10)}${n.pinned ? ' [pinned]' : ''}: ${clip(n.text, 400)}`).join('\n')}`)
  if (f.calls.length) lines.push(`Calls (newest first):\n${f.calls.slice(0, 10).map((c) => `- ${c.at.slice(0, 16).replace('T', ' ')}: ${c.outcome ?? 'not logged'}${c.note ? ` — ${clip(c.note, 200)}` : ''}`).join('\n')}`)
  if (f.meetings.length) lines.push(`Meetings:\n${f.meetings.slice(0, 8).map((m) => `- ${m.at.slice(0, 16).replace('T', ' ')}: ${m.title} (${m.status})`).join('\n')}`)
  if (f.messages.length) lines.push(`Recent messages (oldest first):\n${f.messages.slice(-30).map((m) => `${m.from === 'customer' ? 'Customer' : 'Us'}: ${clip(m.text, 300)}`).join('\n')}`)

  const system = [
    'You brief a sales or support agent who is about to call or reply to a customer.',
    'Use only the facts given. Never invent details. If something is unknown, leave it out.',
    'Write in plain, short sentences. No greeting, no headings, no markdown symbols other than "- " for list items.',
    'Format:',
    'First line: one sentence on who they are and where things stand.',
    'Then up to 5 "- " lines: what they want or asked about, open questions or promises, objections or worries, and the last contact.',
    'Last line starting with "Next: " — the single most useful next step.',
    `Write in this language: ${language}. Today is ${now.toISOString().slice(0, 10)}.`,
  ].join('\n')
  return { system, user: lines.join('\n\n') }
}

export function cleanBriefing(text: string): string {
  return text
    .replace(/\r/g, '')
    .replace(/^#+\s*/gm, '')
    .replace(/\*\*/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, 2000)
}

/** Is there anything to brief on beyond a name? */
export function hasBriefingFacts(f: BriefingFacts): boolean {
  return Boolean(f.lead || f.app?.length || f.notes.length || f.calls.length || f.meetings.length || f.deals.length || f.messages.length)
}
