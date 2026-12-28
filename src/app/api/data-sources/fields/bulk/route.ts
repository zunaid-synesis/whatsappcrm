import { NextResponse, after } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { propertyLabel } from '@/lib/data-sources/core'
import { loadFields, recomputeAccount, refreshProfilesSoon } from '@/lib/data-sources/server'

const MAX_FIELDS = 40

// Add several Mixpanel profile properties as fields at once. Ones already added are skipped.
export async function POST(request: Request) {
  try {
    const { accountId } = await requireRole('admin')
    const body = (await request.json().catch(() => null)) as { properties?: unknown } | null
    const wanted = Array.isArray(body?.properties)
      ? [...new Set(body.properties.filter((p): p is string => typeof p === 'string' && !!p.trim() && p.length <= 200).map((p) => p.trim()))]
      : []
    if (!wanted.length) return NextResponse.json({ error: 'Pick at least one property.' }, { status: 400 })
    const db = supabaseAdmin()
    const fields = await loadFields(db, accountId)
    const have = new Set(fields.filter((f) => f.kind === 'profile_property').map((f) => f.property))
    const toAdd = wanted.filter((p) => !have.has(p))
    if (fields.length + toAdd.length > MAX_FIELDS) {
      return NextResponse.json({ error: `Up to ${MAX_FIELDS} activity fields; you can add ${Math.max(0, MAX_FIELDS - fields.length)} more.` }, { status: 400 })
    }
    if (toAdd.length) {
      const rows = toAdd.map((p, i) => ({ account_id: accountId, label: propertyLabel(p), kind: 'profile_property', property: p, position: fields.length + i }))
      const { error } = await db.from('activity_fields').insert(rows)
      if (error) throw error
      await refreshProfilesSoon(db, accountId)
      after(() => recomputeAccount(supabaseAdmin(), accountId).catch((e) => console.error('[fields] recompute failed', e)))
    }
    return NextResponse.json({ added: toAdd.length, skipped: wanted.length - toAdd.length })
  } catch (err) {
    return toErrorResponse(err)
  }
}
