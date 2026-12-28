import type { SupabaseClient } from '@supabase/supabase-js'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { decrypt } from '@/lib/whatsapp/encryption'
import { sendMessageToConversation } from '@/lib/whatsapp/send-message'
import { lastCustomerMessageAt } from '@/lib/messenger/config'
import { resolveTemplateRow } from '@/lib/whatsapp/template-body'
import { resolveConversationByPhone } from '@/lib/whatsapp/resolve-conversation'
import { notifyUserPush } from '@/lib/push/send'
import { mirrorMeeting } from './sync'
import {
  countPlaceholders,
  customerMessage,
  hostAlert,
  templateValues,
  type NoticeEvent,
  type NoticeFacts,
} from './messages'

const WINDOW_MS = 24 * 60 * 60 * 1000

/** The app's public origin for links in messages. */
export function siteOrigin(fallback?: string | null): string {
  const explicit = process.env.NEXT_PUBLIC_SITE_URL?.trim().replace(/\/+$/, '')
  if (explicit) return explicit
  if (fallback) return fallback.replace(/\/+$/, '')
  const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim()
  return vercel ? `https://${vercel}` : 'http://localhost:3000'
}

function openManageToken(enc: string | null | undefined): string | null {
  if (!enc) return null
  try {
    return decrypt(enc)
  } catch {
    return null
  }
}

export interface NoticeContext {
  meeting: {
    id: string
    account_id: string
    host_user_id: string
    contact_id: string | null
    conversation_id: string | null
    starts_at: string
    ends_at: string
    created_at: string
    accepted_at: string | null
    status: string
    meeting_url: string | null
    guest_name: string | null
    guest_phone: string | null
    guest_timezone: string | null
    cancel_reason: string | null
    manage_token_enc: string | null
    meeting_type_id: string | null
    title: string
    source: string
  }
  typeName: string
  /** The meeting type's slug, for a "pick another time" link to the same type. */
  typeSlug: string | null
  hostName: string
  page: {
    slug: string
    timezone: string
    notify_customer: boolean
    reminder_offsets_min: number[]
    wa_template: { name: string; language?: string | null } | null
  } | null
}

const MEETING_FIELDS =
  'id, account_id, host_user_id, contact_id, conversation_id, starts_at, ends_at, created_at, accepted_at, status, meeting_url, guest_name, guest_phone, guest_timezone, cancel_reason, manage_token_enc, meeting_type_id, title, source'

export async function loadNoticeContext(db: SupabaseClient, meetingId: string): Promise<NoticeContext | null> {
  const { data: meeting } = await db.from('meetings').select(MEETING_FIELDS).eq('id', meetingId).maybeSingle()
  if (!meeting) return null
  const [{ data: type }, { data: host }, { data: page }] = await Promise.all([
    meeting.meeting_type_id
      ? db.from('meeting_types').select('name, slug').eq('id', meeting.meeting_type_id).maybeSingle()
      : Promise.resolve({ data: null }),
    db.from('profiles').select('full_name').eq('user_id', meeting.host_user_id).maybeSingle(),
    db
      .from('booking_pages')
      .select('slug, timezone, notify_customer, reminder_offsets_min, wa_template')
      .eq('user_id', meeting.host_user_id)
      .maybeSingle(),
  ])
  return {
    meeting: meeting as NoticeContext['meeting'],
    typeName: (type?.name as string | undefined) ?? (meeting.title as string).split(':')[0] ?? 'Meeting',
    typeSlug: (type?.slug as string | undefined) ?? null,
    hostName: ((host?.full_name as string | null) ?? '').trim() || 'your host',
    page: (page as NoticeContext['page']) ?? null,
  }
}

export function noticeFacts(ctx: NoticeContext, origin: string, extra: { minutesBefore?: number } = {}): NoticeFacts {
  const token = openManageToken(ctx.meeting.manage_token_enc)
  return {
    guestName: ctx.meeting.guest_name || 'there',
    typeName: ctx.typeName,
    hostName: ctx.hostName,
    startsAt: ctx.meeting.starts_at,
    timezone: ctx.meeting.guest_timezone || ctx.page?.timezone || 'UTC',
    meetingUrl: ctx.meeting.meeting_url,
    manageUrl: token ? `${origin}/book/manage/${token}` : null,
    bookUrl: ctx.page ? `${origin}/book/${ctx.page.slug}${ctx.typeSlug ? `/${ctx.typeSlug}` : ''}` : null,
    minutesBefore: extra.minutesBefore,
    pending: ctx.meeting.status === 'requested',
  }
}

/** Claim a notice; false if it was already claimed (sent or in flight). */
async function claim(db: SupabaseClient, ctx: NoticeContext, kind: string): Promise<boolean> {
  const { data, error } = await db
    .from('meeting_notices')
    .upsert({ meeting_id: ctx.meeting.id, account_id: ctx.meeting.account_id, kind, status: 'pending' }, {
      onConflict: 'meeting_id,kind',
      ignoreDuplicates: true,
    })
    .select('id')
  if (error) {
    console.warn('[booking] notice claim failed:', error.message)
    return false
  }
  return (data?.length ?? 0) > 0
}

async function settle(
  db: SupabaseClient,
  meetingId: string,
  kind: string,
  status: 'sent' | 'skipped' | 'failed',
  channel: string | null,
  detail: string | null,
) {
  await db
    .from('meeting_notices')
    .update({ status, channel, detail: detail?.slice(0, 300) ?? null })
    .eq('meeting_id', meetingId)
    .eq('kind', kind)
}

/** The chat to write in: the booking's own, else the contact's latest. */
async function findConversation(db: SupabaseClient, ctx: NoticeContext) {
  const { meeting } = ctx
  if (meeting.conversation_id) {
    const { data } = await db
      .from('conversations')
      .select('id, channel')
      .eq('id', meeting.conversation_id)
      .eq('account_id', meeting.account_id)
      .maybeSingle()
    if (data) return data as { id: string; channel: string | null }
  }
  if (!meeting.contact_id) return null
  const { data } = await db
    .from('conversations')
    .select('id, channel')
    .eq('account_id', meeting.account_id)
    .eq('contact_id', meeting.contact_id)
    .order('last_message_at', { ascending: false, nullsFirst: false })
    .limit(1)
  return (data?.[0] as { id: string; channel: string | null } | undefined) ?? null
}

/**
 * Send one message to the customer in their chat, once per `kind`.
 * WhatsApp outside the 24-hour window uses the host's chosen template;
 * without one, and on Messenger, it's skipped and logged.
 */
export async function sendCustomerNotice(
  ctx: NoticeContext,
  event: NoticeEvent,
  kind: string,
  facts: NoticeFacts,
  opts: { db?: SupabaseClient; now?: number } = {},
): Promise<'sent' | 'skipped' | 'failed' | 'duplicate'> {
  const db = opts.db ?? supabaseAdmin()
  const now = opts.now ?? Date.now()
  // Claim first, even when messages are off, so the reminder sweep
  // (which alerts the host on the same claim) runs once per reminder.
  if (!(await claim(db, ctx, kind))) return 'duplicate'
  if (ctx.page && !ctx.page.notify_customer) {
    await settle(db, ctx.meeting.id, kind, 'skipped', null, 'Messages to customers are off')
    return 'skipped'
  }

  const accountId = ctx.meeting.account_id
  const template = ctx.page?.wa_template?.name ? ctx.page.wa_template : null
  try {
    let conv = await findConversation(db, ctx)
    if (!conv && template && ctx.meeting.guest_phone) {
      // No chat yet: a template may open one on WhatsApp.
      const phone = ctx.meeting.guest_phone.startsWith('+') ? ctx.meeting.guest_phone : `+${ctx.meeting.guest_phone}`
      const r = await resolveConversationByPhone(db, accountId, phone, ctx.meeting.guest_name)
      conv = { id: r.conversationId, channel: 'whatsapp' }
      if (!ctx.meeting.contact_id || !ctx.meeting.conversation_id) {
        await db
          .from('meetings')
          .update({ contact_id: ctx.meeting.contact_id ?? r.contactId, conversation_id: r.conversationId })
          .eq('id', ctx.meeting.id)
      }
    }
    if (!conv) {
      await settle(db, ctx.meeting.id, kind, 'skipped', null, 'No chat with this customer yet')
      return 'skipped'
    }

    const channel = conv.channel === 'messenger' ? 'messenger' : 'whatsapp'
    const last = await lastCustomerMessageAt(db, conv.id)
    const inWindow = !!last && now - Date.parse(last) < WINDOW_MS

    if (inWindow) {
      await sendMessageToConversation(db, accountId, {
        conversationId: conv.id,
        messageType: 'text',
        contentText: customerMessage(event, facts),
        senderId: null,
      })
      await settle(db, ctx.meeting.id, kind, 'sent', channel, null)
      return 'sent'
    }

    if (channel === 'whatsapp' && template) {
      const resolved = await resolveTemplateRow(db, accountId, template.name, template.language ?? null)
      const values = templateValues(facts, countPlaceholders(resolved.row?.body_text))
      await sendMessageToConversation(db, accountId, {
        conversationId: conv.id,
        messageType: 'template',
        templateName: template.name,
        templateLanguage: resolved.language,
        templateParams: values,
        senderId: null,
      })
      await settle(db, ctx.meeting.id, kind, 'sent', channel, `Template ${template.name}`)
      return 'sent'
    }

    await settle(
      db,
      ctx.meeting.id,
      kind,
      'skipped',
      channel,
      channel === 'messenger'
        ? 'Outside Messenger’s 24-hour reply window'
        : 'Outside WhatsApp’s 24-hour window and no template chosen',
    )
    return 'skipped'
  } catch (err) {
    const msg = (err as Error)?.message ?? 'Send failed'
    console.warn('[booking] customer notice failed:', msg)
    await settle(db, ctx.meeting.id, kind, 'failed', null, msg)
    return 'failed'
  }
}

const NOTIFICATION_TYPE = {
  booked: 'meeting_booked',
  requested: 'meeting_requested',
  rescheduled: 'meeting_rescheduled',
  cancelled: 'meeting_cancelled',
} as const

/** Push + in-app alert for the host. */
export async function alertHost(
  ctx: NoticeContext,
  event: 'booked' | 'requested' | 'rescheduled' | 'cancelled' | 'reminder',
  opts: { db?: SupabaseClient; minutesBefore?: number; inApp?: boolean } = {},
): Promise<void> {
  const db = opts.db ?? supabaseAdmin()
  const { meeting } = ctx
  const text = hostAlert(event, {
    guestName: meeting.guest_name || 'Guest',
    typeName: ctx.typeName,
    startsAt: meeting.starts_at,
    hostTimezone: ctx.page?.timezone || meeting.guest_timezone || 'UTC',
    minutesBefore: opts.minutesBefore,
    reason: meeting.cancel_reason,
  })
  if (event !== 'reminder' && opts.inApp !== false) {
    const { error } = await db.from('notifications').insert({
      account_id: meeting.account_id,
      user_id: meeting.host_user_id,
      type: NOTIFICATION_TYPE[event],
      conversation_id: meeting.conversation_id,
      contact_id: meeting.contact_id,
      meeting_id: meeting.id,
      title: text.title,
      body: text.body,
    })
    if (error) console.warn('[booking] in-app alert failed:', error.message)
  }
  await notifyUserPush({
    db,
    userId: meeting.host_user_id,
    payload: {
      title: text.title,
      body: text.body,
      tag: `meeting-${meeting.id}`,
      url: event === 'requested' ? `/calendar?meeting=${meeting.id}` : meeting.conversation_id ? `/inbox?c=${meeting.conversation_id}` : '/calendar',
      renotify: true,
    },
  })
}

/**
 * Everything that follows a booking change: the customer's message in
 * the chat and the host's alert. `byHost` = the host made the change
 * themselves (no alert to them). Never throws; run it inside after().
 */
export type MeetingChange = 'booked' | 'requested' | 'accepted' | 'declined' | 'rescheduled' | 'cancelled'

export interface NoticeOutcome {
  status: 'sent' | 'skipped' | 'failed' | 'duplicate' | 'none'
  detail: string | null
}

/**
 * Everything that follows a booking change: the customer's message in
 * the chat and the host's alert. `byHost` = the host made the change
 * themselves (no alert to them). Accepting and declining are always the
 * team's own doing, so they never alert the host. Returns what happened
 * to the customer's message. Never throws; run it inside after() unless
 * the caller needs the outcome.
 */
export async function afterMeetingChange(
  meetingId: string,
  event: MeetingChange,
  opts: { origin?: string | null; byHost?: boolean; db?: SupabaseClient; skipCalendar?: boolean } = {},
): Promise<NoticeOutcome> {
  try {
    const db = opts.db ?? supabaseAdmin()
    // Google / Outlook first: a new Meet / Teams link goes into the
    // customer's confirmation. A request isn't on the calendar until it
    // is accepted (a calendar event would invite the guest).
    const mirror = event === 'booked' || event === 'accepted' ? 'booked' : event === 'declined' ? 'cancelled' : event === 'requested' ? null : event
    if (!opts.skipCalendar && mirror) await mirrorMeeting(db, meetingId, mirror)
    const ctx = await loadNoticeContext(db, meetingId)
    if (!ctx) return { status: 'none', detail: null }
    const facts = noticeFacts(ctx, siteOrigin(opts.origin))
    const customerEvent: NoticeEvent = event === 'booked' ? 'confirmation' : event
    const kind = event === 'booked' ? 'confirmation' : event === 'rescheduled' ? `rescheduled:${ctx.meeting.starts_at}` : event
    let outcome: NoticeOutcome = { status: 'none', detail: null }
    // Only bookings the customer made get messages (not internal ones).
    if (ctx.meeting.source === 'booking_page') {
      const status = await sendCustomerNotice(ctx, customerEvent, kind, facts, { db })
      const { data: notice } = await db.from('meeting_notices').select('detail').eq('meeting_id', meetingId).eq('kind', kind).maybeSingle()
      outcome = { status, detail: (notice?.detail as string | null) ?? null }
    }
    if (!opts.byHost && event !== 'accepted' && event !== 'declined') await alertHost(ctx, event, { db })
    return outcome
  } catch (err) {
    console.warn('[booking] after-change failed:', (err as Error)?.message)
    return { status: 'failed', detail: (err as Error)?.message ?? null }
  }
}
