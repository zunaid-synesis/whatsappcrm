import { NextResponse } from 'next/server'
import { toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { can, requirePermission } from '@/lib/auth/permissions-server'
import { hasMinRole } from '@/lib/auth/roles'
import { loadStages } from '@/lib/leads/server'
import { loadOutcomes } from '@/lib/calls/server'
import { LEAD_SOURCES } from '@/lib/leads/core'

// CC8: everything the filter builder offers to pick from.
export async function GET() {
  try {
    const ctx = await requirePermission('leads.filter')
    const db = supabaseAdmin()
    const [stages, outcomes, tags, custom, activity] = await Promise.all([
      loadStages(db, ctx.accountId),
      loadOutcomes(db, ctx.accountId),
      db.from('tags').select('id, name, color').eq('account_id', ctx.accountId).order('name'),
      db.from('custom_fields').select('id, field_name').eq('account_id', ctx.accountId).order('field_name'),
      db.from('activity_fields').select('id, label, kind, enabled').eq('account_id', ctx.accountId).order('position'),
    ])
    return NextResponse.json({
      stages: stages.map((s) => ({ id: s.id, name: s.name, color: s.color, kind: s.kind })),
      sources: LEAD_SOURCES,
      outcomes: outcomes.map((o) => ({ key: o.key, label: o.label })),
      tags: tags.data ?? [],
      custom_fields: (custom.data ?? []).map((f: { id: string; field_name: string }) => ({ id: f.id, label: f.field_name })),
      activity_fields: activity.data ?? [],
      all: can(ctx, 'leads.view_all'),
      canAssign: hasMinRole(ctx.role, 'admin') || can(ctx, 'leads.assign'),
      canExport: can(ctx, 'leads.export'),
      canShare: true,
      isAdmin: hasMinRole(ctx.role, 'admin'),
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}
