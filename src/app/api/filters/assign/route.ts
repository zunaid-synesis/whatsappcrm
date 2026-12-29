import { NextResponse, after } from 'next/server'
import { ForbiddenError, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { can, requirePermission } from '@/lib/auth/permissions-server'
import { hasMinRole } from '@/lib/auth/roles'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { isMember } from '@/lib/leads/access'
import { logLeadEvent } from '@/lib/leads/server'
import { isUuid } from '@/lib/filters/core'
import { resultFromBody } from '@/lib/filters/request'
import { notifyUserPush } from '@/lib/push/send'

// CC8: give every matching (or picked) lead to one person, or to nobody.
export async function POST(request: Request) {
  try {
    const ctx = await requirePermission('leads.filter')
    if (!hasMinRole(ctx.role, 'admin') && !can(ctx, 'leads.assign')) throw new ForbiddenError('Only admins and team leads can assign leads.')
    const limit = checkRateLimit(`filter-assign:${ctx.userId}`, { limit: 20, windowMs: 10 * 60_000 })
    if (!limit.success) return rateLimitResponse(limit)
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    const db = supabaseAdmin()
    const owner = body?.owner === null || body?.owner === 'none' ? null : body?.owner === 'me' ? ctx.userId : body?.owner
    if (owner !== null && !isUuid(owner)) return NextResponse.json({ error: 'Pick who gets the leads.' }, { status: 400 })
    if (owner && !(await isMember(db, ctx.accountId, owner))) return NextResponse.json({ error: 'Unknown team member.' }, { status: 400 })
    const out = await resultFromBody(db, ctx, body)
    if ('error' in out) return NextResponse.json({ error: out.error }, { status: 400 })

    const moving = out.result.rows.filter((r) => r.owner !== owner)
    const now = new Date().toISOString()
    for (let i = 0; i < moving.length; i += 200) {
      const part = moving.slice(i, i + 200).map((r) => r.id)
      const { error } = await db
        .from('leads')
        .update({ owner_id: owner, claimed_at: owner ? now : null, updated_at: now, last_activity_at: now })
        .eq('account_id', ctx.accountId)
        .in('id', part)
      if (error) throw error
      // Open follow-up tasks go with the lead.
      await db.from('tasks').update({ assignee_id: owner, updated_at: now }).eq('account_id', ctx.accountId).eq('source', 'follow_up').eq('status', 'open').in('lead_id', part)
    }
    for (const r of moving) await logLeadEvent(db, { leadId: r.id, accountId: ctx.accountId, userId: ctx.userId, kind: 'owner', from: r.owner, to: owner })
    if (owner && owner !== ctx.userId && moving.length) {
      const one = moving.length === 1 ? moving[0] : null
      const title = one ? `Lead assigned to you: ${one.name ?? one.phone ?? ''}`.slice(0, 200) : `${moving.length} leads assigned to you`
      const url = one ? `/leads?lead=${one.id}` : '/leads?owner=me'
      await db.from('notifications').insert({ account_id: ctx.accountId, user_id: owner, type: 'lead_new', actor_user_id: ctx.userId, lead_id: one?.id ?? null, contact_id: one?.contact_id ?? null, title })
      after(() => notifyUserPush({ db, userId: owner, kind: 'lead', payload: { title, body: '', url, tag: `assign-${ctx.userId}` } }).then(() => undefined))
    }
    return NextResponse.json({ assigned: moving.length, matched: out.result.rows.length })
  } catch (err) {
    return toErrorResponse(err)
  }
}
