/**
 * The call waiting for its after-call card, kept in localStorage so a
 * page reload (or coming back from the phone app) still shows the card.
 * Browser only.
 */

export interface PendingCall {
  id: string
  leadId: string | null
  contactName: string | null
  startedAt: number
}

const KEY = 'wacrm:pending-call'
export const PENDING_CALL_EVENT = 'wacrm:pending-call'
/** Fired with { leadId, callId } after the card is saved. */
export const CALL_LOGGED_EVENT = 'wacrm:call-logged'

export function getPendingCall(): PendingCall | null {
  try {
    const raw = window.localStorage.getItem(KEY)
    if (!raw) return null
    const p = JSON.parse(raw) as PendingCall
    // Forget calls older than 12 hours.
    if (!p?.id || Date.now() - p.startedAt > 12 * 3600_000) {
      window.localStorage.removeItem(KEY)
      return null
    }
    return p
  } catch {
    return null
  }
}

export function setPendingCall(p: PendingCall): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(p))
  } catch {
    // Private mode: the card still shows for this page.
  }
  window.dispatchEvent(new CustomEvent(PENDING_CALL_EVENT, { detail: p }))
}

export function clearPendingCall(): void {
  try {
    window.localStorage.removeItem(KEY)
  } catch {
    // ignore
  }
  window.dispatchEvent(new CustomEvent(PENDING_CALL_EVENT, { detail: null }))
}
