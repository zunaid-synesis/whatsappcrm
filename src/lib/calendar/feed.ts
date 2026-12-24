import { createHash, randomBytes } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { decrypt, encrypt } from '@/lib/whatsapp/encryption'
import { buildIcs, type IcsEvent } from './ics'

/**
 * The private subscribe link (ICS feed) per member, for Outlook desktop,
 * Windows Calendar, Apple Calendar, Google and phones. The calendar app
 * re-reads it on its own schedule. Only the hash is looked up; the token
 * itself is kept encrypted so the member can see their link again.
 */

export const isFeedToken = (t: string) => /^[A-Za-z0-9_-]{43}$/.test(t)
export const hashFeedToken = (t: string) => createHash('sha256').update(t).digest('hex')

export async function getFeedToken(db: SupabaseClient, userId: string, rotate = false): Promise<string> {
  if (!rotate) {
    const { data } = await db.from('calendar_feeds').select('token_enc').eq('user_id', userId).maybeSingle()
    if (data?.token_enc) {
      try {
        return decrypt(data.token_enc as string)
      } catch {
        /* unreadable after a key change: make a new one */
      }
    }
  }
  const token = randomBytes(32).toString('base64url')
  const { error } = await db
    .from('calendar_feeds')
    .upsert({ user_id: userId, token_hash: hashFeedToken(token), token_enc: encrypt(token), created_at: new Date().toISOString() }, {
      onConflict: 'user_id',
    })
  if (error) throw error
  return token
}

/** The feed's text for the member owning `token`, or null. */
export async function buildFeedForToken(db: SupabaseClient, token: string, now = Date.now()): Promise<string | null> {
  if (!isFeedToken(token)) return null
  const { data: feed } = await db.from('calendar_feeds').select('user_id').eq('token_hash', hashFeedToken(token)).maybeSingle()
  if (!feed) return null
  const userId = feed.user_id as string
  const [{ data: meetings }, { data: profile }] = await Promise.all([
    db
      .from('meetings')
      .select('id, title, starts_at, ends_at, status, meeting_url, guest_name, guest_phone, guest_email, notes, updated_at')
      .eq('host_user_id', userId)
      .in('status', ['scheduled', 'cancelled', 'completed'])
      .gte('ends_at', new Date(now - 60 * 86400_000).toISOString())
      .lte('starts_at', new Date(now + 365 * 86400_000).toISOString())
      .order('starts_at')
      .limit(2000),
    db.from('profiles').select('full_name').eq('user_id', userId).maybeSingle(),
  ])
  const events: IcsEvent[] = (meetings ?? []).map((m) => {
    const guest = [m.guest_name, m.guest_phone, m.guest_email].filter(Boolean).join(' · ')
    return {
      uid: `${m.id}@wacrm`,
      start: Date.parse(m.starts_at as string),
      end: Date.parse(m.ends_at as string),
      title: m.title as string,
      description: [guest && `Guest: ${guest}`, m.meeting_url && `Join: ${m.meeting_url}`, m.notes].filter(Boolean).join('\n') || null,
      location: (m.meeting_url as string | null) ?? null,
      url: (m.meeting_url as string | null) ?? null,
      status: m.status === 'cancelled' ? 'CANCELLED' : 'CONFIRMED',
      updated: m.updated_at ? Date.parse(m.updated_at as string) : now,
    }
  })
  const name = ((profile?.full_name as string | null) ?? '').trim()
  return buildIcs(events, { calendarName: name ? `CRM meetings · ${name}` : 'CRM meetings' })
}
