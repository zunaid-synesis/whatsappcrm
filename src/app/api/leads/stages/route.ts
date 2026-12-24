import { NextResponse } from 'next/server'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { cleanStages, entryStage } from '@/lib/leads/core'
import { loadStages } from '@/lib/leads/server'
import { defaultStageNames } from '@/lib/leads/stage-names'

// The workspace's lead stages (seeded with defaults on first use), with lead counts.
export async function GET() {
  try {
    const { accountId } = await getCurrentAccount()
    const db = supabaseAdmin()
    const stages = await loadStages(db, accountId, await defaultStageNames())
    const counts: Record<string, number> = {}
    await Promise.all(
      stages.map(async (s) => {
        const { count } = await db.from('leads').select('id', { count: 'exact', head: true }).eq('account_id', accountId).eq('stage_id', s.id)
        counts[s.id] = count ?? 0
      }),
    )
    return NextResponse.json({ stages: stages.map((s) => ({ ...s, lead_count: counts[s.id] ?? 0 })) })
  } catch (err) {
    return toErrorResponse(err)
  }
}

// Save the whole ordered list. Leads in a removed stage move to the first open stage.
export async function PUT(request: Request) {
  try {
    const { accountId } = await requireRole('admin')
    const body = (await request.json().catch(() => null)) as { stages?: unknown } | null
    const clean = cleanStages(body?.stages)
    if ('error' in clean) return NextResponse.json({ error: clean.error }, { status: 400 })
    const db = supabaseAdmin()
    const existing = await loadStages(db, accountId, await defaultStageNames())
    const existingIds = new Set(existing.map((s) => s.id))

    const saved: { id: string; kind: string; position: number }[] = []
    for (const [position, s] of clean.stages.entries()) {
      if (s.id && existingIds.has(s.id)) {
        const { error } = await db.from('lead_stages').update({ name: s.name, color: s.color, kind: s.kind, position }).eq('id', s.id).eq('account_id', accountId)
        if (error) throw error
        saved.push({ id: s.id, kind: s.kind, position })
      } else {
        const { data, error } = await db.from('lead_stages').insert({ account_id: accountId, name: s.name, color: s.color, kind: s.kind, position }).select('id').single()
        if (error) throw error
        saved.push({ id: data.id as string, kind: s.kind, position })
      }
    }
    const keep = new Set(saved.map((s) => s.id))
    const removed = existing.filter((s) => !keep.has(s.id)).map((s) => s.id)
    if (removed.length) {
      const target = entryStage(saved as { id: string; kind: 'open' | 'won' | 'lost'; position: number }[])
      if (!target) return NextResponse.json({ error: 'Keep at least one open stage.' }, { status: 400 })
      const { error: moveError } = await db
        .from('leads')
        .update({ stage_id: target.id, stage_changed_at: new Date().toISOString() })
        .eq('account_id', accountId)
        .in('stage_id', removed)
      if (moveError) throw moveError
      const { error: delError } = await db.from('lead_stages').delete().eq('account_id', accountId).in('id', removed)
      if (delError) throw delError
    }
    return NextResponse.json({ stages: await loadStages(db, accountId) })
  } catch (err) {
    return toErrorResponse(err)
  }
}
