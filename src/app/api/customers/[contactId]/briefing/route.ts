import { NextResponse, after } from 'next/server'
import { getLocale } from 'next-intl/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { loadAiConfig } from '@/lib/ai/config'
import { generateReply } from '@/lib/ai/generate'
import { logAiUsage } from '@/lib/ai/usage'
import { AiError } from '@/lib/ai/types'
import { loadBriefingFacts } from '@/lib/customer/server'
import { buildBriefingPrompt, cleanBriefing, hasBriefingFacts } from '@/lib/customer/core'

export const maxDuration = 60

const LANGUAGES: Record<string, string> = { en: 'English', es: 'Spanish', pt: 'Portuguese', ko: 'Korean' }

// "What we know": a short AI briefing on this customer before a call or reply.
export async function POST(_request: Request, { params }: { params: Promise<{ contactId: string }> }) {
  try {
    const { accountId, userId } = await requireRole('agent')
    const userLimit = checkRateLimit(`ai-draft:${userId}`, RATE_LIMITS.aiDraft)
    if (!userLimit.success) return rateLimitResponse(userLimit)
    const accountLimit = checkRateLimit(`ai-draft-acct:${accountId}`, RATE_LIMITS.aiDraftAccount)
    if (!accountLimit.success) return rateLimitResponse(accountLimit)

    const { contactId } = await params
    const db = supabaseAdmin()
    const facts = await loadBriefingFacts(db, accountId, contactId)
    if (!facts) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    if (!hasBriefingFacts(facts)) return NextResponse.json({ error: 'Nothing to go on yet: no messages, notes, calls or lead details.', code: 'no_facts' }, { status: 400 })

    const config = await loadAiConfig(db, accountId).catch(() => null)
    if (!config) return NextResponse.json({ error: 'Set up AI in Settings → AI to get briefings.', code: 'ai_not_configured' }, { status: 400 })

    const locale = await getLocale().catch(() => 'en')
    const prompt = buildBriefingPrompt(facts, LANGUAGES[locale] ?? 'English', new Date())
    const result = await generateReply({ config, systemPrompt: prompt.system, messages: [{ role: 'user', content: prompt.user }] })
    after(async () => {
      try {
        await logAiUsage(db, { accountId, conversationId: null, mode: 'draft', provider: result.provider, model: result.model, usage: result.usage })
      } catch {
        // best-effort
      }
    })
    return NextResponse.json({ briefing: cleanBriefing(result.text), generated_at: new Date().toISOString() })
  } catch (err) {
    if (err instanceof AiError) return NextResponse.json({ error: err.message, code: err.code }, { status: err.status })
    return toErrorResponse(err)
  }
}
