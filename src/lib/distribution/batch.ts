import type { SupabaseClient } from '@supabase/supabase-js'
import type { PermissionContext } from '@/lib/auth/permissions-server'
import { isUuid } from '@/lib/filters/core'
import { resultFromBody } from '@/lib/filters/request'
import { MAX_AGENTS, MAX_BATCH, type BatchLead } from './core'
import { leadsOwnedBy } from './server'

/**
 * The leads to share out, from the request: a filter result or picked
 * leads (Filters menu), or the leads of agents being pulled back from.
 */
export async function batchFromBody(db: SupabaseClient, ctx: PermissionContext, body: Record<string, unknown> | null): Promise<{ leads: BatchLead[]; pulledFrom: string[] } | { error: string }> {
  if (Array.isArray(body?.pull_from)) {
    const from = [...new Set(body.pull_from.filter(isUuid))].slice(0, MAX_AGENTS)
    if (!from.length) return { error: 'Pick who to take leads back from.' }
    const leads = await leadsOwnedBy(db, ctx, from, body?.open_only !== false)
    if (leads.length > MAX_BATCH) return { error: `That is more than ${MAX_BATCH} leads. Pull back from fewer people at a time.` }
    return { leads, pulledFrom: from }
  }
  if (!body?.definition && !Array.isArray(body?.ids)) return { error: 'Choose the leads to share out first.' }
  const out = await resultFromBody(db, ctx, body)
  if ('error' in out) return out
  if (out.result.rows.length > MAX_BATCH) return { error: `That is more than ${MAX_BATCH} leads. Narrow the filter or pick fewer.` }
  const leads = [...out.result.rows].sort((a, b) => (a.created_at ?? '').localeCompare(b.created_at ?? '')).map((r) => ({ id: r.id, source: r.source, owner_id: r.owner }))
  return { leads, pulledFrom: [] }
}
