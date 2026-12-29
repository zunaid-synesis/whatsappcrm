import { NextResponse, after } from 'next/server'
import { getLocale } from 'next-intl/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { loadAiConfig } from '@/lib/ai/config'
import { generateReply } from '@/lib/ai/generate'
import { logAiUsage } from '@/lib/ai/usage'
import { AiError } from '@/lib/ai/types'
import { buildDayPrompt, cleanSummary, hasDayFacts } from '@/lib/my-day/core'
import { loadMyDay } from '@/lib/my-day/server'
import { agentName, tzFrom } from '@/lib/my-day/request'

const LANGUAGES: Record<string, string> = { en: 'English', es: 'Spanish', pt: 'Portuguese', ko: 'Korean' }

// CC11: write (or rewrite) today's plan with AI. The ranking stays the code's.
export async function POST(request: Request) {
  try {
    const { accountId, userId } = await getCurrentAccount()
    const limit = checkRateLimit(`my-day-ai:${userId}`, { limit: 10, windowMs: 60 * 60_000 })
    if (!limit.success) return rateLimitResponse(limit)
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    const tz = tzFrom(body?.tz)
    const db = supabaseAdmin()
    const myDay = await loadMyDay(db, accountId, userId, await agentName(db, userId), tz)
    if (!hasDayFacts(myDay.facts)) return NextResponse.json({ error: 'Nothing planned today: no meetings, tasks or leads to call.', code: 'empty_day' }, { status: 400 })
    const config = await loadAiConfig(db, accountId).catch(() => null)
    if (!config) return NextResponse.json({ error: 'Set up AI in Settings → AI to get a written plan.', code: 'ai_not_configured' }, { status: 400 })
    const locale = await getLocale().catch(() => 'en')
    const prompt = buildDayPrompt(myDay.facts, LANGUAGES[locale] ?? 'English', tz)
    const result = await generateReply({ config, systemPrompt: prompt.system, messages: [{ role: 'user', content: prompt.user }] })
    after(() => logAiUsage(db, { accountId, conversationId: null, mode: 'draft', provider: result.provider, model: result.model, usage: result.usage }).catch(() => undefined))
    const summary = cleanSummary(result.text)
    const generated_at = new Date().toISOString()
    await db.from('my_day').upsert({ user_id: userId, day: myDay.day, account_id: accountId, summary, generated_at }, { onConflict: 'user_id,day' })
    return NextResponse.json({ summary, generated_at })
  } catch (err) {
    if (err instanceof AiError) return NextResponse.json({ error: err.message, code: err.code }, { status: err.status })
    return toErrorResponse(err)
  }
}
