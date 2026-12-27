import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { hasMinRole } from '@/lib/auth/roles'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { NOTE_COLUMNS, cleanNoteText } from '@/lib/customer/core'

async function loadNote(id: string, accountId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null
  const { data } = await supabaseAdmin().from('contact_notes').select('id, user_id').eq('id', id).eq('account_id', accountId).maybeSingle()
  return data as { id: string; user_id: string } | null
}

// Pin / unpin (any agent), or edit the text (the author, or an admin).
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { accountId, userId, role } = await requireRole('agent')
    const { id } = await params
    const note = await loadNote(id, accountId)
    if (!note) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const body = (await request.json().catch(() => null)) as { text?: unknown; pinned?: unknown } | null
    const patch: Record<string, unknown> = {}
    if (typeof body?.pinned === 'boolean') patch.pinned = body.pinned
    if (body?.text !== undefined) {
      if (note.user_id !== userId && !hasMinRole(role, 'admin')) return NextResponse.json({ error: 'Only the author can edit this note.' }, { status: 403 })
      const text = cleanNoteText(body.text)
      if (!text) return NextResponse.json({ error: 'Write a note (up to 5000 characters).' }, { status: 400 })
      patch.note_text = text
      patch.updated_at = new Date().toISOString()
    }
    if (!Object.keys(patch).length) return NextResponse.json({ error: 'Nothing to change' }, { status: 400 })
    const { data, error } = await supabaseAdmin().from('contact_notes').update(patch).eq('id', id).select(NOTE_COLUMNS).single()
    if (error) throw error
    return NextResponse.json({ note: data })
  } catch (err) {
    return toErrorResponse(err)
  }
}

// Delete (the author, or an admin).
export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { accountId, userId, role } = await requireRole('agent')
    const { id } = await params
    const note = await loadNote(id, accountId)
    if (!note) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    if (note.user_id !== userId && !hasMinRole(role, 'admin')) return NextResponse.json({ error: 'Only the author can delete this note.' }, { status: 403 })
    const { error } = await supabaseAdmin().from('contact_notes').delete().eq('id', id)
    if (error) throw error
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
