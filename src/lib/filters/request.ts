import type { SupabaseClient } from '@supabase/supabase-js'
import type { PermissionContext } from '@/lib/auth/permissions-server'
import { isValidTimeZone } from '@/lib/calendar/tz'
import { cleanDefinition, isUuid, type FilterDefinition } from './core'
import { activityKinds, runFilter, type FilterResult } from './server'

const MAX_IDS = 10_000

/** Body of run / assign / export: a definition, or picked lead ids (checked against the definition's visibility). */
export async function resultFromBody(db: SupabaseClient, ctx: PermissionContext, body: Record<string, unknown> | null): Promise<{ result: FilterResult; definition: FilterDefinition; tz: string } | { error: string }> {
  const kinds = await activityKinds(db, ctx.accountId)
  const d = cleanDefinition(body?.definition ?? { op: 'and', groups: [] }, kinds)
  if ('error' in d) return d
  const tz = typeof body?.tz === 'string' && isValidTimeZone(body.tz) ? body.tz : 'UTC'
  let ids: string[] | undefined
  if (Array.isArray(body?.ids)) {
    ids = [...new Set(body.ids.filter(isUuid))].slice(0, MAX_IDS)
    if (!ids.length) return { error: 'Pick at least one lead.' }
  }
  const result = await runFilter(db, ctx, d.definition, tz, ids)
  return { result, definition: d.definition, tz }
}
