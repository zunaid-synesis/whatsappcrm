import type { SupabaseClient } from '@supabase/supabase-js'
import { DEFAULT_COUNTRY, isCountryCode, type CountryCode } from './normalize'

const cache = new Map<string, { country: CountryCode | null; at: number }>()
const TTL_MS = 60_000

/**
 * The workspace's default country for reading phone numbers. Cached for a
 * minute. Falls back to Bangladesh if the setting can't be read (before
 * migration 093, or a read error), so matching never breaks.
 */
export async function accountCountry(db: SupabaseClient, accountId: string): Promise<CountryCode | null> {
  const hit = cache.get(accountId)
  if (hit && Date.now() - hit.at < TTL_MS) return hit.country
  let country: CountryCode | null = DEFAULT_COUNTRY
  try {
    const { data, error } = await db.from('accounts').select('default_country').eq('id', accountId).maybeSingle()
    if (!error && data) {
      const v = (data as { default_country?: unknown }).default_country
      country = v === null ? null : isCountryCode(v) ? v : DEFAULT_COUNTRY
    }
  } catch {
    // keep the default
  }
  cache.set(accountId, { country, at: Date.now() })
  return country
}

/** Forget the cached value (after the setting changes). */
export function clearAccountCountry(accountId: string): void {
  cache.delete(accountId)
}
