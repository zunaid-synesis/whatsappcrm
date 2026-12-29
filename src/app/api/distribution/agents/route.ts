import { NextResponse } from 'next/server'
import { toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { requirePermission } from '@/lib/auth/permissions-server'
import { loadAiConfig } from '@/lib/ai/config'
import { agentScore } from '@/lib/distribution/core'
import { agentStats, eligibleAgents } from '@/lib/distribution/server'

// CC9: who can receive leads, with their workload and results.
export async function GET() {
  try {
    const ctx = await requirePermission('leads.assign')
    const db = supabaseAdmin()
    const agents = await eligibleAgents(db, ctx.accountId)
    const stats = await agentStats(db, ctx.accountId, agents, [...agents.keys()])
    const avg = stats.reduce((s, a) => s + a.open_leads, 0) / Math.max(1, stats.length)
    const ai = await loadAiConfig(db, ctx.accountId).catch(() => null)
    return NextResponse.json({
      agents: stats.map((a) => ({ user_id: a.user_id, name: a.name, open_leads: a.open_leads, follow_ups_due: a.follow_ups_due, won_90d: a.won_90d, lost_90d: a.lost_90d, score: agentScore(a, avg) })).sort((x, y) => x.name.localeCompare(y.name)),
      aiReady: !!ai,
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}
