/**
 * Demo requests: the rules for accepting one. Pure, easy to test.
 */

export type AcceptRefusal = 'not_requested' | 'past' | 'moved' | 'no_link'

export interface AcceptCheck {
  status: string
  startsAt: string
  /** The start time the host saw when they opened the request. */
  seenStartsAt: string | null
  now: number
  /** A link is available: typed in, already on the meeting, the page's fixed link, or a calendar that makes one. */
  hasLink: boolean
}

export function checkAccept(c: AcceptCheck): { ok: true } | { ok: false; reason: AcceptRefusal } {
  if (c.status !== 'requested') return { ok: false, reason: 'not_requested' }
  if (!(Date.parse(c.startsAt) > c.now)) return { ok: false, reason: 'past' }
  if (!c.seenStartsAt || Date.parse(c.seenStartsAt) !== Date.parse(c.startsAt)) return { ok: false, reason: 'moved' }
  if (!c.hasLink) return { ok: false, reason: 'no_link' }
  return { ok: true }
}

export const ACCEPT_ERRORS: Record<AcceptRefusal, { status: number; error: string }> = {
  not_requested: { status: 409, error: 'This request was already answered or withdrawn.' },
  past: { status: 409, error: 'This request is for a time that has passed. Decline it so the customer can pick another time.' },
  moved: { status: 409, error: 'The customer moved this request to another time. Check the new time and accept again.' },
  no_link: {
    status: 400,
    error: 'Add a meeting link first: type one in, set a fixed link on your booking page, or connect Google or Outlook to create one.',
  },
}

/** Why the customer was not told, in plain words, from a notice's status and detail. */
export function notNotifiedText(status: string | null, detail: string | null): string | null {
  if (status === 'sent') return null
  return detail || (status === 'failed' ? 'The message could not be sent.' : 'No message was sent.')
}
