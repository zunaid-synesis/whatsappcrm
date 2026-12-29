/**
 * CC11 "My day": who to call first (ranked by code) and the prompt for
 * the AI write-up. Pure: no database.
 */

export type Reason = 'overdue' | 'due_today' | 'new_today' | 'never_called' | 'retry' | 'stale' | 'valuable' | 'called_today'

export interface RankLead {
  id: string
  follow_up_at: string | null
  /** When it became mine (claimed_at), else created_at. */
  assigned_at: string | null
  last_activity_at: string | null
  value: number | null
  calls: number
  last_call_at: string | null
  last_connected: boolean | null
}

export interface Ranked {
  id: string
  score: number
  reasons: Reason[]
}

const HOUR = 3_600_000
const DAY = 24 * HOUR

/** Score one lead for "call first". Higher first; reasons say why. */
export function scoreLead(l: RankLead, now: number, dayStart: number, dayEnd: number): Ranked {
  let score = 0
  const reasons: Reason[] = []
  const fu = l.follow_up_at ? Date.parse(l.follow_up_at) : NaN
  if (Number.isFinite(fu) && fu < now) {
    score += 60 + Math.min(30, (now - fu) / HOUR / 4)
    reasons.push('overdue')
  } else if (Number.isFinite(fu) && fu < dayEnd) {
    score += 50
    reasons.push('due_today')
  }
  const assigned = l.assigned_at ? Date.parse(l.assigned_at) : NaN
  if (l.calls === 0) {
    if (Number.isFinite(assigned) && assigned >= dayStart - DAY) {
      score += 45
      reasons.push('new_today')
    } else {
      score += 25
      reasons.push('never_called')
    }
  }
  const lastCall = l.last_call_at ? Date.parse(l.last_call_at) : NaN
  if (Number.isFinite(lastCall) && lastCall >= dayStart) {
    score -= 40
    reasons.push('called_today')
  } else if (l.calls > 0 && l.last_connected === false && Number.isFinite(lastCall) && now - lastCall > DAY) {
    score += 15
    reasons.push('retry')
  }
  const act = l.last_activity_at ? Date.parse(l.last_activity_at) : NaN
  if (Number.isFinite(act) && now - act > 7 * DAY) {
    score += 10
    reasons.push('stale')
  }
  if (l.value && l.value > 0) {
    const bump = Math.min(10, Math.log10(l.value + 1) * 2)
    score += bump
    if (bump >= 5) reasons.push('valuable')
  }
  return { id: l.id, score: Math.round(score), reasons }
}

/** The leads worth calling today, best first. Leads with nothing pressing are left out. */
export function rankCallFirst(leads: RankLead[], now: number, dayStart: number, dayEnd: number, limit = 10): Ranked[] {
  return leads
    .map((l) => scoreLead(l, now, dayStart, dayEnd))
    .filter((r) => r.score >= 20 && !r.reasons.includes('called_today'))
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
    .slice(0, limit)
}

const REASON_TEXT: Record<Reason, string> = {
  overdue: 'follow-up overdue',
  due_today: 'follow-up due today',
  new_today: 'new lead, not called yet',
  never_called: 'never called',
  retry: 'last call did not connect',
  stale: 'no activity for over a week',
  valuable: 'high value',
  called_today: 'already called today',
}

export interface DayFacts {
  day: string
  agent_name: string
  meetings: { starts_at: string; title: string; contact_name: string | null; company: string | null }[]
  tasks: { description: string | null; type: string | null; due_at: string | null; overdue: boolean; lead_name: string | null; priority: string }[]
  new_leads: { name: string | null; source: string }[]
  pending_count: number
  open_leads: number
  call_first: { name: string | null; company: string | null; stage: string | null; reasons: Reason[]; app: string[] }[]
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

/** Facts only; the model writes. No phone numbers or emails go in. */
export function buildDayPrompt(f: DayFacts, language: string, tz: string): { system: string; user: string } {
  const time = (iso: string) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit' }).format(new Date(iso))
  const lines: string[] = [`Agent: ${f.agent_name}. Today: ${f.day}. Open leads: ${f.open_leads}.`]
  if (f.meetings.length) lines.push(`Meetings / demos today:\n${f.meetings.map((m) => `- ${time(m.starts_at)} ${clip(m.title, 80)}${m.contact_name ? ` with ${clip(m.contact_name, 60)}` : ''}${m.company ? ` (${clip(m.company, 60)})` : ''}`).join('\n')}`)
  const overdue = f.tasks.filter((t) => t.overdue)
  if (f.tasks.length) lines.push(`Tasks due today: ${f.tasks.length} (${overdue.length} overdue)\n${f.tasks.slice(0, 12).map((t) => `- ${t.type ?? 'Task'}${t.lead_name ? ` · ${clip(t.lead_name, 60)}` : ''}${t.description ? `: ${clip(t.description, 120)}` : ''}${t.overdue ? ' [overdue]' : ''}${t.priority !== 'normal' ? ` [${t.priority}]` : ''}`).join('\n')}`)
  if (f.new_leads.length) lines.push(`New leads assigned today: ${f.new_leads.length} (${[...new Set(f.new_leads.map((l) => l.source))].join(', ')})`)
  if (f.pending_count) lines.push(`Leads never called: ${f.pending_count}`)
  if (f.call_first.length)
    lines.push(
      `Call first (already ranked, keep this order):\n${f.call_first
        .map((c, i) => `${i + 1}. ${clip(c.name ?? 'Unnamed lead', 60)}${c.company ? ` (${clip(c.company, 60)})` : ''}${c.stage ? `, ${c.stage}` : ''}: ${c.reasons.map((r) => REASON_TEXT[r]).join(', ')}${c.app.length ? `; app: ${c.app.slice(0, 3).join('; ')}` : ''}`)
        .join('\n')}`,
    )
  const system = [
    'You write a short morning plan for a sales agent, from the facts given only. Never invent anything.',
    'Plain short sentences. No greeting, no headings, no markdown other than "- " list items.',
    'Format: one opening line on the shape of the day (meetings, follow-ups, new leads).',
    'Then up to 5 "- " lines: who to call first and why (keep the given order), fitting calls around meetings, and anything overdue.',
    'End with one line starting "Tip: " with a single practical suggestion grounded in the facts.',
    `Write in ${language}.`,
  ].join('\n')
  return { system, user: lines.join('\n\n') }
}

export function cleanSummary(text: string): string {
  return text.replace(/\r/g, '').replace(/^#+\s*/gm, '').replace(/\*\*/g, '').replace(/\n{3,}/g, '\n\n').trim().slice(0, 2500)
}

export function hasDayFacts(f: DayFacts): boolean {
  return Boolean(f.meetings.length || f.tasks.length || f.new_leads.length || f.call_first.length || f.pending_count)
}
