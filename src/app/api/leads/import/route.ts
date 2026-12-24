import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { cleanLeadInput } from '@/lib/leads/core'
import { createLead, loadStages } from '@/lib/leads/server'
import { defaultStageNames } from '@/lib/leads/stage-names'

export const maxDuration = 60
const MAX_ROWS = 200

/**
 * Import one batch of mapped rows from an Excel/CSV file (the browser
 * reads the file and sends batches of up to 200 rows).
 * Body: { file_name, stage_id?, on_duplicate: 'merge' | 'skip', first_row, rows: [...] }
 */
export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('agent')
    const limit = checkRateLimit(`lead-import:${userId}`, { limit: 120, windowMs: 10 * 60_000 })
    if (!limit.success) return rateLimitResponse(limit)
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    if (!Array.isArray(body?.rows) || body.rows.length === 0 || body.rows.length > MAX_ROWS) {
      return NextResponse.json({ error: `Send between 1 and ${MAX_ROWS} rows.` }, { status: 400 })
    }
    const db = supabaseAdmin()
    const stages = await loadStages(db, accountId, await defaultStageNames())
    const stageId = typeof body.stage_id === 'string' && stages.some((s) => s.id === body.stage_id) ? body.stage_id : null
    const onDuplicate = body.on_duplicate === 'skip' ? 'skip' : 'merge'
    const fileName = typeof body.file_name === 'string' ? body.file_name.slice(0, 200) : null
    const firstRow = Number.isInteger(body.first_row) ? (body.first_row as number) : 2

    const counts = { created: 0, merged: 0, skipped: 0 }
    const invalid: { row: number; error: string }[] = []
    const rows = body.rows as unknown[]
    let next = 0
    // A few at a time: each lead is several small queries.
    await Promise.all(
      Array.from({ length: 5 }, async () => {
        while (next < rows.length) {
          const i = next++
          const clean = cleanLeadInput(rows[i])
          if ('error' in clean) {
            invalid.push({ row: firstRow + i, error: clean.error })
            continue
          }
          try {
            const r = await createLead(db, {
              accountId,
              userId,
              actingUserId: userId,
              input: clean.lead,
              source: 'import',
              sourceDetail: fileName,
              stageId,
              stages,
              onDuplicate,
            })
            if (r.status === 'created') counts.created++
            else if (r.status === 'merged') counts.merged++
            else counts.skipped++
          } catch (err) {
            invalid.push({ row: firstRow + i, error: (err as Error).message?.slice(0, 200) || 'Could not save' })
          }
        }
      }),
    )
    invalid.sort((a, b) => a.row - b.row)
    return NextResponse.json({ ...counts, invalid })
  } catch (err) {
    return toErrorResponse(err)
  }
}
