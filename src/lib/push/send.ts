import webpush from 'web-push'
import type { SupabaseClient } from '@supabase/supabase-js'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { loadAiConfig } from '@/lib/ai/config'
import { decrypt } from '@/lib/whatsapp/encryption'
import {
  DEFAULT_NOTIFICATION_LABELS,
  buildNotificationContent,
  conversationHref,
  pickContactDisplayName,
} from '@/lib/notifications/browser-notify'
import type { ContentType } from '@/types'
import { isAllowedPushEndpoint } from './endpoint'
import { inQuietHours, parsePushPrefs, selectRecipients, type PushChannel, type PushMember } from './prefs'

/** A subscription is dropped after this many failures in a row. */
export const MAX_PUSH_FAILURES = 5
/** The AI pause on a conversation lapses after this long (see auto-reply). */
const AI_PAUSE_MS = 24 * 60 * 60 * 1000

export interface PushPayload {
  title: string
  body: string
  /** Same tag = the new notification replaces the old one. */
  tag: string
  url: string
  /** Conversations with unread messages, for the app-icon badge. */
  badgeCount?: number
  /** Ring/vibrate again when a notification with the same tag replaces one. */
  renotify?: boolean
}

export interface VapidConfig {
  publicKey: string
  privateKey: string
  subject: string
}

export function getVapidConfig(): VapidConfig | null {
  const publicKey = process.env.VAPID_PUBLIC_KEY?.trim()
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim()
  const subject = process.env.VAPID_SUBJECT?.trim() || 'mailto:admin@example.com'
  if (!publicKey || !privateKey) return null
  return { publicKey, privateKey, subject }
}

const CHANNEL_LABEL: Record<PushChannel, string> = { whatsapp: 'WhatsApp', messenger: 'Messenger' }

/** The notification text for one customer message. */
export function buildPushPayload(args: {
  conversationId: string
  channel: PushChannel
  contactName: string | null
  contentType: ContentType
  text: string | null
  hidePreview: boolean
  badgeCount?: number
}): PushPayload {
  const { title, body } = buildNotificationContent(
    { id: '', conversation_id: args.conversationId, sender_type: 'customer', content_type: args.contentType, content_text: args.text },
    args.contactName,
    DEFAULT_NOTIFICATION_LABELS,
  )
  const channel = CHANNEL_LABEL[args.channel]
  return {
    title: `${title} · ${channel}`,
    body: args.hidePreview ? `New ${channel} message` : body || `New ${channel} message`,
    tag: args.conversationId,
    url: conversationHref(args.conversationId),
    badgeCount: args.badgeCount,
    renotify: true,
  }
}

export type PushOutcome = 'ok' | 'gone' | 'failed'

/** 404/410 = the browser unsubscribed; anything else may be temporary. */
export function classifyPushError(err: unknown): PushOutcome {
  const status = (err as { statusCode?: number } | null)?.statusCode
  return status === 404 || status === 410 ? 'gone' : 'failed'
}

interface SubscriptionRow {
  id: string
  user_id: string
  endpoint: string
  p256dh: string
  auth: string
  failure_count: number
}

export type PushDeliver = (
  sub: { endpoint: string; keys: { p256dh: string; auth: string } },
  payload: string,
  options: { TTL: number; urgency: 'high'; topic?: string; vapidDetails: VapidConfig },
) => Promise<unknown>

const defaultDeliver: PushDeliver = (sub, payload, { vapidDetails, ...options }) =>
  webpush.sendNotification(sub, payload, {
    ...options,
    vapidDetails: {
      subject: vapidDetails.subject,
      publicKey: vapidDetails.publicKey,
      privateKey: vapidDetails.privateKey,
    },
    timeout: 8000,
  })

/**
 * Send one payload to a set of subscriptions and keep the table tidy:
 * a gone subscription is deleted, a failing one counts up and is
 * deleted after MAX_PUSH_FAILURES, a working one is reset.
 * Returns how many devices accepted the push.
 */
export async function deliverToSubscriptions(
  db: SupabaseClient,
  subs: SubscriptionRow[],
  payloadFor: (sub: SubscriptionRow) => PushPayload,
  opts: { vapid: VapidConfig; deliver?: PushDeliver; now?: Date } ,
): Promise<number> {
  const deliver = opts.deliver ?? defaultDeliver
  const now = (opts.now ?? new Date()).toISOString()
  let sent = 0
  await Promise.all(
    subs.map(async (sub) => {
      if (!isAllowedPushEndpoint(sub.endpoint)) {
        await db.from('push_subscriptions').delete().eq('id', sub.id)
        return
      }
      let outcome: PushOutcome = 'ok'
      try {
        const payload = payloadFor(sub)
        // A topic replaces a not-yet-delivered push for the same
        // conversation (base64url, at most 32 chars: a uuid without dashes).
        const topic = payload.tag.replace(/[^A-Za-z0-9]/g, '').slice(0, 32) || undefined
        await deliver(
          { endpoint: sub.endpoint, keys: { p256dh: decrypt(sub.p256dh), auth: decrypt(sub.auth) } },
          JSON.stringify(payload),
          { TTL: 60 * 60, urgency: 'high', topic, vapidDetails: opts.vapid },
        )
      } catch (err) {
        outcome = classifyPushError(err)
        if (outcome === 'failed') {
          console.warn('[push] delivery failed:', (err as { statusCode?: number; message?: string })?.statusCode ?? (err as Error)?.message)
        }
      }
      if (outcome === 'ok') {
        sent++
        await db.from('push_subscriptions').update({ failure_count: 0, last_used_at: now }).eq('id', sub.id)
      } else if (outcome === 'gone' || sub.failure_count + 1 >= MAX_PUSH_FAILURES) {
        await db.from('push_subscriptions').delete().eq('id', sub.id)
      } else {
        await db.from('push_subscriptions').update({ failure_count: sub.failure_count + 1 }).eq('id', sub.id)
      }
    }),
  )
  return sent
}

async function isAiHandling(db: SupabaseClient, accountId: string, conv: {
  ai_autoreply_disabled?: boolean | null
  ai_autoreply_disabled_at?: string | null
}, now: Date): Promise<boolean> {
  const config = await loadAiConfig(db, accountId).catch(() => null)
  if (!config || !config.autoReplyEnabled) return false
  if (!conv.ai_autoreply_disabled) return true
  const at = conv.ai_autoreply_disabled_at ? Date.parse(conv.ai_autoreply_disabled_at) : NaN
  return Number.isFinite(at) && now.getTime() - at >= AI_PAUSE_MS
}

/**
 * Push a new customer message to the workspace's devices. Called from
 * the WhatsApp and Messenger webhooks inside after(), once the message
 * is stored (never for our own or the AI's replies). Never throws.
 */
export async function notifyInboundMessage(args: {
  accountId: string
  conversationId: string
  channel: PushChannel
  contentType: ContentType
  text: string | null
  deliver?: PushDeliver
  db?: SupabaseClient
  now?: Date
}): Promise<void> {
  try {
    const vapid = getVapidConfig()
    if (!vapid) return
    const db = args.db ?? supabaseAdmin()
    const now = args.now ?? new Date()

    const { data: memberRows, error: memberErr } = await db
      .from('profiles')
      .select('user_id, push_prefs')
      .eq('account_id', args.accountId)
    if (memberErr || !memberRows?.length) return
    const userIds = memberRows.map((m) => m.user_id as string)

    const { data: subs, error: subErr } = await db
      .from('push_subscriptions')
      .select('id, user_id, endpoint, p256dh, auth, failure_count')
      .in('user_id', userIds)
    if (subErr || !subs?.length) return

    const { data: conv } = await db
      .from('conversations')
      .select('id, account_id, assigned_agent_id, ai_autoreply_disabled, ai_autoreply_disabled_at, contact:contacts(name, wa_username, phone)')
      .eq('id', args.conversationId)
      .eq('account_id', args.accountId)
      .maybeSingle()
    if (!conv) return

    const members: PushMember[] = memberRows.map((m) => ({
      userId: m.user_id as string,
      prefs: parsePushPrefs(m.push_prefs),
    }))
    const withDevices = new Set(subs.map((s) => s.user_id as string))
    const candidates = members.filter((m) => withDevices.has(m.userId))
    const aiHandling = candidates.some((m) => m.prefs.skipWhenAi)
      ? await isAiHandling(db, args.accountId, conv, now)
      : false
    const recipients = selectRecipients(
      candidates,
      { channel: args.channel, assignedAgentId: (conv.assigned_agent_id as string | null) ?? null, aiHandling },
      now,
    )
    if (!recipients.length) return
    const prefsByUser = new Map(recipients.map((r) => [r.userId, r.prefs]))

    const { count: badgeCount } = await db
      .from('conversations')
      .select('id', { count: 'exact', head: true })
      .eq('account_id', args.accountId)
      .gt('unread_count', 0)

    const contact = (conv as { contact?: unknown }).contact as
      | { name?: string | null; wa_username?: string | null; phone?: string | null }
      | null
    const contactName = pickContactDisplayName(Array.isArray(contact) ? contact[0] : contact)

    const targets = (subs as SubscriptionRow[]).filter((s) => prefsByUser.has(s.user_id))
    await deliverToSubscriptions(
      db,
      targets,
      (sub) =>
        buildPushPayload({
          conversationId: args.conversationId,
          channel: args.channel,
          contactName,
          contentType: args.contentType,
          text: args.text,
          hidePreview: prefsByUser.get(sub.user_id)?.hidePreview ?? false,
          badgeCount: badgeCount ?? undefined,
        }),
      { vapid, deliver: args.deliver, now },
    )
  } catch (err) {
    console.error('[push] notifyInboundMessage failed:', err)
  }
}

/**
 * Push one alert to one person's devices (meeting alerts). Respects
 * their "Meetings" switch and quiet hours. Never throws.
 */
export async function notifyUserPush(args: {
  userId: string
  payload: PushPayload
  db?: SupabaseClient
  deliver?: PushDeliver
  now?: Date
  /** 'digest' = the morning summary the person scheduled themselves. */
  kind?: 'meeting' | 'digest' | 'lead' | 'followup'
}): Promise<number> {
  try {
    const vapid = getVapidConfig()
    if (!vapid) return 0
    const db = args.db ?? supabaseAdmin()
    const now = args.now ?? new Date()
    const { data: profile } = await db.from('profiles').select('push_prefs').eq('user_id', args.userId).maybeSingle()
    const prefs = parsePushPrefs(profile?.push_prefs)
    if (args.kind === 'digest') {
      if (!prefs.digest.enabled) return 0
    } else if (args.kind === 'lead') {
      if (!prefs.leads || inQuietHours(prefs, now)) return 0
    } else if (args.kind === 'followup') {
      if (!prefs.followUps || inQuietHours(prefs, now)) return 0
    } else if (!prefs.meetings || inQuietHours(prefs, now)) return 0
    const { data: subs } = await db
      .from('push_subscriptions')
      .select('id, user_id, endpoint, p256dh, auth, failure_count')
      .eq('user_id', args.userId)
    if (!subs?.length) return 0
    return await deliverToSubscriptions(db, subs as SubscriptionRow[], () => args.payload, {
      vapid,
      deliver: args.deliver,
      now,
    })
  } catch (err) {
    console.warn('[push] user alert failed:', (err as Error)?.message)
    return 0
  }
}
