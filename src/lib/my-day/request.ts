import type { SupabaseClient } from '@supabase/supabase-js'
import { isValidTimeZone } from '@/lib/calendar/tz'

export function tzFrom(value: unknown): string {
  return typeof value === 'string' && isValidTimeZone(value) ? value : 'UTC'
}

export async function agentName(db: SupabaseClient, userId: string): Promise<string> {
  const { data } = await db.from('profiles').select('full_name').eq('user_id', userId).maybeSingle()
  return ((data?.full_name as string | null) ?? '').trim().split(/\s+/)[0] || 'Agent'
}
