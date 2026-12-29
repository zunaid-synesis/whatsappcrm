import { NextResponse, after } from 'next/server'
import { getLocale } from 'next-intl/server'
import { toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { requirePermission } from '@/lib/auth/permissions-server'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { loadAiConfig } from '@/lib/ai/config'
import { generateReply } from '@/lib/ai/generate'
import { logAiUsage } from '@/lib/ai/usage'
import { AiError } from '@/lib/ai/types'
import { isUuid } from '@/lib/filters/core'
import { MAX_AGENTS, MODES, assign, balanceCounts, buildPrompt, evenCounts, fixCounts, parseSuggestion, scoreCounts, type Mode, type Suggestion } from '@/lib/distribution/core'
import { batchFromBody } from '@/lib/distribution/batch'
import { agentStats, eligibleAgents } from '@/lib/distribution/server'

const LANGUAGES: Record<string, string> = { en: 'English', es: 'Spanish', pt: 'Portuguese', ko: 'Korean' }

// CC9: work out who would get which leads. Nothing changes until /apply.
export async function POST(request: Request) {
  try {
    const ctx = await requirePermission('leads.assign')
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    const mode = MODES.includes(body?.mode as Mode) ? (body?.mode as Mode) : 'even'
    const limit = checkRateLimit(`distribute-${mode === 'ai' ? 'ai' : 'plan'}:${ctx.userId}`, mode === 'ai' ? { limit: 20, windowMs: 10 * 60_000 } : { limit: 120, windowMs: 60_000 })
    if (!limit.success) return rateLimitResponse(limit)
    const db = supabaseAdmin()

    const batch = await batchFromBody(db, ctx, body)
    if ('error' in batch) return NextResponse.json({ error: batch.error }, { status: 400 })
    if (!batch.leads.length) return NextResponse.json({ error: 'No leads to share out.' }, { status: 400 })
    const by_source: Record<string, number> = {}
    for (const l of batch.leads) by_source[l.source] = (by_source[l.source] ?? 0) + 1

    // Pull back without passing on: everything goes back to unassigned.
    if (body?.unassign === true) {
      return NextResponse.json({ total: batch.leads.length, by_source, counts: {}, assignments: batch.leads.map((l) => ({ lead_id: l.id, owner_id: null })), suggestion: null })
    }

    const eligible = await eligibleAgents(db, ctx.accountId)
    const agents = [...new Set((Array.isArray(body?.agents) ? body.agents : []).filter(isUuid))].filter((a) => eligible.has(a)).slice(0, MAX_AGENTS)
    if (!agents.length) return NextResponse.json({ error: 'Pick at least one person to share the leads with.' }, { status: 400 })
    const total = batch.leads.length

    let counts: Record<string, number>
    let suggestion: Suggestion | null = null
    if (mode === 'manual') {
      const asked = (body?.counts ?? {}) as Record<string, unknown>
      counts = Object.fromEntries(agents.map((a) => [a, Math.max(0, Math.floor(Number(asked[a]) || 0))]))
      const sum = Object.values(counts).reduce((s, n) => s + n, 0)
      if (sum > total) return NextResponse.json({ error: `You picked ${sum} but there are only ${total} leads.` }, { status: 400 })
    } else if (mode === 'even') {
      counts = evenCounts(total, agents)
    } else {
      const stats = await agentStats(db, ctx.accountId, eligible, agents)
      if (mode === 'balance') {
        counts = balanceCounts(total, agents, Object.fromEntries(stats.map((s) => [s.user_id, s.open_leads])))
      } else {
        const config = await loadAiConfig(db, ctx.accountId).catch(() => null)
        if (!config) return NextResponse.json({ error: 'Set up AI in Settings → AI to get a suggested split.', code: 'ai_not_configured' }, { status: 400 })
        const locale = await getLocale().catch(() => 'en')
        const prompt = buildPrompt(stats, { total, by_source }, LANGUAGES[locale] ?? 'English')
        const result = await generateReply({ config, systemPrompt: prompt.system, messages: [{ role: 'user', content: prompt.user }] })
        after(() => logAiUsage(db, { accountId: ctx.accountId, conversationId: null, mode: 'draft', provider: result.provider, model: result.model, usage: result.usage }).catch(() => undefined))
        suggestion = parseSuggestion(result.text, agents, total, Object.keys(by_source))
        if (!suggestion) {
          // The AI's answer couldn't be used: fall back to the plain score split, and say so.
          suggestion = { counts: scoreCounts(total, stats), prefer: {}, reasons: {}, summary: '', }
          return NextResponse.json({ total, by_source, counts: suggestion.counts, assignments: assign(batch.leads, suggestion.counts), suggestion: { ...suggestion, fallback: true } })
        }
        counts = suggestion.counts
      }
    }
    counts = mode === 'manual' ? counts : fixCounts(counts, total, agents)
    const assignments = assign(batch.leads, counts, suggestion?.prefer ?? {})
    return NextResponse.json({ total, by_source, counts, assignments, suggestion })
  } catch (err) {
    if (err instanceof AiError) return NextResponse.json({ error: err.message, code: err.code }, { status: err.status })
    return toErrorResponse(err)
  }
}
