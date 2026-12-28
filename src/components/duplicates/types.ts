import type { ReviewPair } from '@/lib/duplicates/review';

export type Pair = ReviewPair & { can_decide: boolean };

export const DUPLICATES_CHANGED = 'wacrm:duplicates-changed';

export function announceDuplicatesChanged(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(DUPLICATES_CHANGED));
}

/** Message key for why two records match. */
export function reasonKey(p: Pick<Pair, 'reason' | 'kind'>): string {
  return p.reason === 'lead_link' ? `reason.lead_link_${p.kind}` : `reason.${p.reason}`;
}
