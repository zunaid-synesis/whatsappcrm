import type { SupabaseClient } from '@supabase/supabase-js'
import { signBookingLink } from './link-token'
import { siteOrigin } from './notify'

export interface BookableType {
  slug: string
  name: string
  enabled: boolean
}

/** The meeting type to offer: the chosen one if it's still on, else the first enabled one. */
export function pickMeetingType<T extends BookableType>(types: T[], slug: string | null | undefined): T | null {
  const on = types.filter((t) => t.enabled)
  if (slug) return on.find((t) => t.slug === slug) ?? null
  return on[0] ?? null
}

export type FlowBookingLink =
  | { ok: true; url: string; typeSlug: string; typeName: string; hostUserId: string }
  | { ok: false; reason: string }

/**
 * The customer's own booking link for a "Book a demo" flow step: the
 * chosen member's booking page (or the chat's assigned agent's), signed
 * for this contact and chat so the booking lands back on them.
 */
export async function resolveFlowBookingLink(
  db: SupabaseClient,
  args: {
    accountId: string
    conversationId: string
    contactId: string
    hostUserId: string | null
    typeSlug: string | null
    origin?: string | null
  },
): Promise<FlowBookingLink> {
  let hostUserId = args.hostUserId
  if (!hostUserId) {
    const { data: conv } = await db
      .from('conversations')
      .select('assigned_agent_id')
      .eq('id', args.conversationId)
      .eq('account_id', args.accountId)
      .maybeSingle()
    hostUserId = (conv?.assigned_agent_id as string | null) ?? null
    if (!hostUserId) return { ok: false, reason: 'No team member chosen and the chat is not assigned to anyone' }
  }
  const { data: member } = await db.from('profiles').select('user_id').eq('user_id', hostUserId).eq('account_id', args.accountId).maybeSingle()
  if (!member) return { ok: false, reason: 'The chosen team member is no longer in this workspace' }
  const { data: page } = await db.from('booking_pages').select('id, slug, enabled').eq('user_id', hostUserId).maybeSingle()
  if (!page?.enabled) return { ok: false, reason: 'The booking page is turned off' }
  const { data: types } = await db.from('meeting_types').select('slug, name, enabled').eq('booking_page_id', page.id).order('position')
  const type = pickMeetingType((types ?? []) as BookableType[], args.typeSlug)
  if (!type) return { ok: false, reason: args.typeSlug ? 'That meeting type is hidden or removed' : 'The booking page has no meeting types' }
  let token: string
  try {
    token = signBookingLink({ contactId: args.contactId, conversationId: args.conversationId })
  } catch (err) {
    return { ok: false, reason: (err as Error).message || 'Could not sign the booking link' }
  }
  const origin = siteOrigin(args.origin)
  if (!origin.startsWith('https://')) return { ok: false, reason: 'The app address is not https, so WhatsApp cannot open it' }
  return {
    ok: true,
    url: `${origin}/book/${page.slug}/${type.slug}?t=${token}`,
    typeSlug: type.slug,
    typeName: type.name,
    hostUserId,
  }
}
