import { createHash } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { loadAiConfig } from '@/lib/ai/config'
import { generateReply } from '@/lib/ai/generate'
import { logAiUsage } from '@/lib/ai/usage'
import { addDays, localDate, zonedToUtc } from './tz'

/**
 * The daily meeting summary: today's meetings for one person, each with
 * a short AI note built from what the CRM knows (contact, company, the
 * booking answers, the latest chat messages, the deal stage). Without
 * AI configured (or if it fails) the list still works, just without notes.
 */

export interface DigestMeeting {
  id: string
  title: string
  starts_at: string
  ends_at: string
  contact_name: string | null
  company: string | null
  conversation_id: string | null
  stage: string | null
  summary: string | null
}

export interface Digest {
  day: string
  tz: string
  count: number
  overview: string | null
  meetings: DigestMeeting[]
  /** 'ok' = AI notes present; 'off' = AI not set up; 'failed' = AI error; 'none' = no meetings. */
  ai: 'ok' | 'off' | 'failed' | 'none'
  generated_at: string
}

/** What the AI is told about one meeting (all optional except the basics). */
export interface MeetingFacts {
  id: string
  time: string
  title: string
  contact: string | null
  company: string | null
  email: string | null
  stage: string | null
  dealValue: string | null
  answers: string[]
  notes: string | null
  lastMessages: string[]
}

/** Start and end (UTC ms) of local day `day` in `tz`. */
export function dayBounds(day: string, tz: string): { start: number; end: number } {
  return { start: zonedToUtc(day, '00:00', tz), end: zonedToUtc(addDays(day, 1), '00:00', tz) }
}

export function todayIn(tz: string, now = Date.now()): string {
  return localDate(now, tz)
}

/** Changes when a meeting is added, moved or cancelled. */
export function meetingsHash(rows: { id: string; starts_at: string; status?: string }[]): string {
  const key = rows
    .map((r) => `${r.id}@${r.starts_at}`)
    .sort()
    .join('|')
  return createHash('sha256').update(key).digest('hex').slice(0, 32)
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

export function buildDigestPrompt(facts: MeetingFacts[], day: string): { system: string; user: string } {
  const system = [
    'You prepare a short morning briefing for a salesperson about their meetings today.',
    'Use only the facts given. Do not invent names, numbers or needs.',
    'Reply with JSON only, no code fences, in this shape:',
    '{"overview": "<one or two sentences about the day>", "items": [{"id": "<meeting id>", "summary": "<max 30 words: who they are, what they want, where the deal stands, anything to prepare>"}]}',
    'Write in the same language as the chat messages when they are clearly in one language; otherwise English.',
  ].join('\n')
  const lines = facts.map((f, i) => {
    const parts = [
      `Meeting ${i + 1} (id ${f.id}) at ${f.time}: ${f.title}`,
      f.contact ? `Contact: ${f.contact}${f.company ? `, ${f.company}` : ''}${f.email ? ` <${f.email}>` : ''}` : null,
      f.stage ? `Deal stage: ${f.stage}${f.dealValue ? ` (${f.dealValue})` : ''}` : null,
      f.answers.length ? `Booking answers: ${f.answers.join(' | ')}` : null,
      f.notes ? `Notes: ${f.notes}` : null,
      f.lastMessages.length ? `Latest chat (oldest first):\n${f.lastMessages.map((m) => `  ${m}`).join('\n')}` : 'No chat history.',
    ]
    return parts.filter(Boolean).join('\n')
  })
  return { system, user: `Date: ${day}. ${facts.length} meeting(s).\n\n${lines.join('\n\n')}` }
}

/** Pull the JSON out of a model reply; tolerant of code fences and chatter. */
export function parseDigestReply(text: string, ids: string[]): { overview: string | null; summaries: Map<string, string> } {
  const summaries = new Map<string, string>()
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) return { overview: null, summaries }
  let parsed: unknown
  try {
    parsed = JSON.parse(text.slice(start, end + 1))
  } catch {
    return { overview: null, summaries }
  }
  const p = parsed as { overview?: unknown; items?: unknown }
  const known = new Set(ids)
  if (Array.isArray(p.items)) {
    for (const it of p.items as { id?: unknown; summary?: unknown }[]) {
      if (typeof it?.id === 'string' && known.has(it.id) && typeof it.summary === 'string' && it.summary.trim()) {
        summaries.set(it.id, clip(it.summary.trim(), 400))
      }
    }
  }
  const overview = typeof p.overview === 'string' && p.overview.trim() ? clip(p.overview.trim(), 600) : null
  return { overview, summaries }
}

interface MeetingRow {
  id: string
  account_id: string
  title: string
  starts_at: string
  ends_at: string
  status: string
  contact_id: string | null
  conversation_id: string | null
  guest_name: string | null
  guest_email: string | null
  answers: Record<string, unknown> | null
  notes: string | null
  contact: { name: string | null; company: string | null; email: string | null } | null
}

export async function loadDayMeetings(db: SupabaseClient, userId: string, day: string, tz: string): Promise<MeetingRow[]> {
  const { start, end } = dayBounds(day, tz)
  const { data, error } = await db
    .from('meetings')
    .select('id, account_id, title, starts_at, ends_at, status, contact_id, conversation_id, guest_name, guest_email, answers, notes, contact:contacts(name, company, email)')
    .eq('host_user_id', userId)
    .eq('status', 'scheduled')
    .gte('starts_at', new Date(start).toISOString())
    .lt('starts_at', new Date(end).toISOString())
    .order('starts_at')
    .limit(30)
  if (error) throw error
  return (data ?? []) as unknown as MeetingRow[]
}

function answerLines(answers: Record<string, unknown> | null): string[] {
  if (!answers || typeof answers !== 'object') return []
  const out: string[] = []
  for (const [k, v] of Object.entries(answers)) {
    if (Array.isArray(v)) {
      for (const qa of v as { question?: string; answer?: string }[]) {
        if (qa?.question && qa?.answer) out.push(`${clip(qa.question, 80)}: ${clip(qa.answer, 200)}`)
      }
    } else if (typeof v === 'string' && v.trim()) {
      out.push(`${clip(k, 80)}: ${clip(v, 200)}`)
    }
  }
  return out.slice(0, 8)
}

function timeIn(ms: number, tz: string): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit' }).format(ms)
}

/** Gather the facts for each meeting (chat, deal) with a few small queries. */
async function gatherFacts(db: SupabaseClient, rows: MeetingRow[], tz: string) {
  const contactIds = [...new Set(rows.map((r) => r.contact_id).filter((x): x is string => !!x))]
  const accountId = rows[0]?.account_id
  const deals = new Map<string, { stage: string | null; value: string | null }>()
  const convByContact = new Map<string, string>()
  if (contactIds.length && accountId) {
    const [{ data: dealRows }, { data: convRows }] = await Promise.all([
      db
        .from('deals')
        .select('contact_id, value, currency, status, updated_at, stage:pipeline_stages(name)')
        .eq('account_id', accountId)
        .in('contact_id', contactIds)
        .order('updated_at', { ascending: false }),
      db
        .from('conversations')
        .select('id, contact_id, last_message_at')
        .eq('account_id', accountId)
        .in('contact_id', contactIds)
        .order('last_message_at', { ascending: false, nullsFirst: false }),
    ])
    for (const d of (dealRows ?? []) as unknown as { contact_id: string; value: number | null; currency: string | null; status: string | null; stage: { name: string } | null }[]) {
      if (deals.has(d.contact_id)) continue
      const stage = d.stage?.name ?? null
      deals.set(d.contact_id, {
        stage: d.status && d.status !== 'active' ? `${stage ?? ''} (${d.status})`.trim() : stage,
        value: d.value ? `${d.value} ${d.currency ?? ''}`.trim() : null,
      })
    }
    for (const c of (convRows ?? []) as { id: string; contact_id: string }[]) {
      if (!convByContact.has(c.contact_id)) convByContact.set(c.contact_id, c.id)
    }
  }

  const facts: MeetingFacts[] = []
  const meta = new Map<string, { conversation_id: string | null; stage: string | null }>()
  await Promise.all(
    rows.map(async (r) => {
      const convId = r.conversation_id ?? (r.contact_id ? convByContact.get(r.contact_id) ?? null : null)
      let lastMessages: string[] = []
      if (convId) {
        const { data: msgs } = await db
          .from('messages')
          .select('sender_type, content_text, created_at')
          .eq('conversation_id', convId)
          .not('content_text', 'is', null)
          .order('created_at', { ascending: false })
          .limit(10)
        lastMessages = ((msgs ?? []) as { sender_type: string; content_text: string }[])
          .reverse()
          .map((m) => `${m.sender_type === 'customer' ? 'Customer' : m.sender_type === 'bot' ? 'AI' : 'Us'}: ${clip(m.content_text.replace(/\s+/g, ' '), 240)}`)
      }
      const deal = r.contact_id ? deals.get(r.contact_id) : undefined
      meta.set(r.id, { conversation_id: convId, stage: deal?.stage ?? null })
      facts.push({
        id: r.id,
        time: timeIn(Date.parse(r.starts_at), tz),
        title: clip(r.title, 160),
        contact: r.contact?.name ?? r.guest_name,
        company: r.contact?.company ?? null,
        email: r.contact?.email ?? r.guest_email,
        stage: deal?.stage ?? null,
        dealValue: deal?.value ?? null,
        answers: answerLines(r.answers),
        notes: r.notes ? clip(r.notes, 400) : null,
        lastMessages,
      })
    }),
  )
  facts.sort((a, b) => rows.findIndex((r) => r.id === a.id) - rows.findIndex((r) => r.id === b.id))
  return { facts, meta }
}

/** Build a fresh digest (calls the AI when configured). */
export async function buildDigest(db: SupabaseClient, userId: string, day: string, tz: string): Promise<{ digest: Digest; hash: string }> {
  const rows = await loadDayMeetings(db, userId, day, tz)
  const hash = meetingsHash(rows)
  const now = new Date().toISOString()
  const base = (r: MeetingRow): DigestMeeting => ({
    id: r.id,
    title: r.title,
    starts_at: r.starts_at,
    ends_at: r.ends_at,
    contact_name: r.contact?.name ?? r.guest_name,
    company: r.contact?.company ?? null,
    conversation_id: r.conversation_id,
    stage: null,
    summary: null,
  })
  if (!rows.length) {
    return { digest: { day, tz, count: 0, overview: null, meetings: [], ai: 'none', generated_at: now }, hash }
  }
  const { facts, meta } = await gatherFacts(db, rows, tz)
  const meetings = rows.map((r) => ({ ...base(r), ...meta.get(r.id) }))

  let ai: Digest['ai'] = 'off'
  let overview: string | null = null
  try {
    const config = await loadAiConfig(db, rows[0].account_id)
    if (config) {
      const prompt = buildDigestPrompt(facts, day)
      const result = await generateReply({ config, systemPrompt: prompt.system, messages: [{ role: 'user', content: prompt.user }] })
      await logAiUsage(db, { accountId: rows[0].account_id, conversationId: null, mode: 'draft', provider: result.provider, model: result.model, usage: result.usage })
      const parsed = parseDigestReply(result.text, rows.map((r) => r.id))
      overview = parsed.overview
      for (const m of meetings) m.summary = parsed.summaries.get(m.id) ?? null
      ai = parsed.summaries.size || overview ? 'ok' : 'failed'
    }
  } catch (err) {
    console.warn('[digest] AI summary failed:', (err as Error)?.message)
    ai = 'failed'
  }
  return { digest: { day, tz, count: rows.length, overview, meetings, ai, generated_at: now }, hash }
}

/**
 * Today's digest from the cache when the meetings haven't changed since,
 * otherwise freshly built and saved. `refresh` forces a rebuild.
 */
export async function getDigest(
  db: SupabaseClient,
  userId: string,
  tz: string,
  opts: { refresh?: boolean; day?: string } = {},
): Promise<Digest> {
  const day = opts.day ?? todayIn(tz)
  if (!opts.refresh) {
    const [{ data: cached }, rows] = await Promise.all([
      db.from('meeting_digests').select('meetings_hash, content, tz').eq('user_id', userId).eq('day', day).maybeSingle(),
      loadDayMeetings(db, userId, day, tz),
    ])
    // A failed AI run is retried on the next visit rather than cached all day.
    const content = cached?.content as Digest | null | undefined
    if (content && cached?.tz === tz && cached.meetings_hash === meetingsHash(rows) && content.ai !== 'failed') return content
  }
  const { digest, hash } = await buildDigest(db, userId, day, tz)
  await db
    .from('meeting_digests')
    .upsert({ user_id: userId, day, tz, meetings_hash: hash, content: digest, generated_at: digest.generated_at }, { onConflict: 'user_id,day' })
  return digest
}

/** Morning push text: "3 meetings today: 10:00 Rahim (Acme), …". */
export function digestPushBody(meetings: Pick<DigestMeeting, 'starts_at' | 'contact_name' | 'company' | 'title'>[], tz: string): string {
  const parts = meetings.slice(0, 4).map((m) => {
    const who = m.contact_name ? `${m.contact_name}${m.company ? ` (${m.company})` : ''}` : m.title
    return `${timeIn(Date.parse(m.starts_at), tz)} ${who}`
  })
  const more = meetings.length > 4 ? ` +${meetings.length - 4}` : ''
  return clip(`${parts.join(', ')}${more}`, 240)
}

/** The morning push's title and body: today's meetings and follow-ups. */
export function morningPush(
  meetings: Pick<DigestMeeting, 'starts_at' | 'contact_name' | 'company' | 'title'>[],
  followUps: string[],
  tz: string,
  /** CC11: other things waiting today (tasks beyond follow-ups, new leads). */
  extra: { tasks?: number; newLeads?: number } = {},
): { title: string; body: string } | null {
  const tasks = extra.tasks ?? 0
  const newLeads = extra.newLeads ?? 0
  if (!meetings.length && !followUps.length) {
    if (!tasks && !newLeads) return null
    const bits = [tasks ? (tasks === 1 ? '1 task' : `${tasks} tasks`) : '', newLeads ? (newLeads === 1 ? '1 new lead' : `${newLeads} new leads`) : ''].filter(Boolean)
    return { title: `${bits.join(' and ')} today`, body: 'Open My day for who to call first.' }
  }
  const m = meetings.length === 1 ? '1 meeting' : `${meetings.length} meetings`
  const f = followUps.length === 1 ? '1 follow-up' : `${followUps.length} follow-ups`
  const title = meetings.length && followUps.length ? `${m} and ${f} today` : meetings.length ? `${m} today` : `${f} today`
  const parts: string[] = []
  if (meetings.length) parts.push(digestPushBody(meetings, tz))
  if (followUps.length) {
    const names = followUps.slice(0, 4).join(', ') + (followUps.length > 4 ? ` +${followUps.length - 4}` : '')
    parts.push(`Follow up: ${names}`)
  }
  if (newLeads) parts.push(newLeads === 1 ? '1 new lead' : `${newLeads} new leads`)
  return { title, body: clip(parts.join(' · '), 240) }
}

/** Is it time for this person's morning push? (within 2 hours after their chosen time) */
export function digestDue(localMin: number, timeMin: number): boolean {
  const diff = localMin - timeMin
  return diff >= 0 && diff < 120
}
