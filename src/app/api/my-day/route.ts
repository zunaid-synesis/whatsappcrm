import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { loadAiConfig } from '@/lib/ai/config'
import { loadMyDay } from '@/lib/my-day/server'
import { agentName, tzFrom } from '@/lib/my-day/request'

// CC11: my day: meetings, tasks, new leads, who to call first, and today's AI write-up if made.
export async function GET(request: Request) {
  try {
    const { accountId, userId } = await getCurrentAccount()
    const db = supabaseAdmin()
    const tz = tzFrom(new URL(request.url).searchParams.get('tz'))
    const myDay = await loadMyDay(db, accountId, userId, await agentName(db, userId), tz)
    const [{ data: saved }, ai] = await Promise.all([
      db.from('my_day').select('summary, generated_at').eq('user_id', userId).eq('day', myDay.day).maybeSingle(),
      loadAiConfig(db, accountId).catch(() => null),
    ])
    const { facts: _facts, ...rest } = myDay
    void _facts
    return NextResponse.json({ ...rest, summary: saved?.summary ?? null, generated_at: saved?.generated_at ?? null, aiReady: !!ai })
  } catch (err) {
    return toErrorResponse(err)
  }
}
