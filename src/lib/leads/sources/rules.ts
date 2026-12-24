import type { SupabaseClient } from '@supabase/supabase-js'
import { isMember } from '../access'
import type { LeadSourceRow } from './core'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Check a source's rules (starting stage, owner, tag) against the
 * workspace. Only the keys present in `raw` are returned.
 */
export async function cleanRules(
  db: SupabaseClient,
  accountId: string,
  raw: Record<string, unknown>,
): Promise<{ rules: Partial<Pick<LeadSourceRow, 'stage_id' | 'owner_id' | 'tag_id' | 'enabled' | 'name'>> } | { error: string }> {
  const rules: Partial<Pick<LeadSourceRow, 'stage_id' | 'owner_id' | 'tag_id' | 'enabled' | 'name'>> = {}
  const idOrNull = (v: unknown) => (v === null || v === '' ? null : typeof v === 'string' && UUID.test(v) ? v : undefined)

  if ('stage_id' in raw) {
    const id = idOrNull(raw.stage_id)
    if (id === undefined) return { error: 'Unknown stage' }
    if (id) {
      const { data } = await db.from('lead_stages').select('id').eq('id', id).eq('account_id', accountId).maybeSingle()
      if (!data) return { error: 'Unknown stage' }
    }
    rules.stage_id = id
  }
  if ('owner_id' in raw) {
    const id = idOrNull(raw.owner_id)
    if (id === undefined || (id && !(await isMember(db, accountId, id)))) return { error: 'Unknown teammate' }
    rules.owner_id = id
  }
  if ('tag_id' in raw) {
    const id = idOrNull(raw.tag_id)
    if (id === undefined) return { error: 'Unknown tag' }
    if (id) {
      const { data } = await db.from('tags').select('id').eq('id', id).eq('account_id', accountId).maybeSingle()
      if (!data) return { error: 'Unknown tag' }
    }
    rules.tag_id = id
  }
  if ('enabled' in raw) {
    if (typeof raw.enabled !== 'boolean') return { error: 'enabled must be true or false' }
    rules.enabled = raw.enabled
  }
  if ('name' in raw) {
    const n = typeof raw.name === 'string' ? raw.name.replace(/\s+/g, ' ').trim().slice(0, 200) : ''
    if (!n) return { error: 'A name is needed' }
    rules.name = n
  }
  return { rules }
}

export async function loadSource(db: SupabaseClient, accountId: string, id: string, columns: string): Promise<LeadSourceRow | null> {
  if (!UUID.test(id)) return null
  const { data } = await db.from('lead_sources').select(columns).eq('id', id).eq('account_id', accountId).maybeSingle()
  return (data as unknown as LeadSourceRow | null) ?? null
}
