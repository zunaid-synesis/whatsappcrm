import { NextResponse } from 'next/server'
import { toErrorResponse } from '@/lib/auth/account'
import { getPermissionContext } from '@/lib/auth/permissions-server'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { cleanTaskInput } from '@/lib/tasks/core'
import { canSeeTask, deleteTask, loadTask, updateTask } from '@/lib/tasks/server'
import { taskErrorResponse } from '../_shared'

const UUID = /^[0-9a-f-]{36}$/i
type Params = { params: Promise<{ id: string }> }

async function load(id: string) {
  const ctx = await getPermissionContext()
  const db = supabaseAdmin()
  const task = UUID.test(id) ? await loadTask(db, ctx.accountId, id) : null
  return { ctx, db, task: task && canSeeTask(ctx, task) ? task : null }
}

// Edit, complete ({ status: 'done' }), reopen or cancel a task.
export async function PATCH(request: Request, { params }: Params) {
  try {
    const { ctx, db, task } = await load((await params).id)
    if (!task) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    if (ctx.role === 'viewer') return NextResponse.json({ error: 'Viewers cannot change tasks.' }, { status: 403 })
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    const clean = cleanTaskInput(body, true)
    if ('error' in clean) return NextResponse.json({ error: clean.error }, { status: 400 })
    const status = body?.status
    if (status !== undefined && status !== 'open' && status !== 'done' && status !== 'cancelled') return NextResponse.json({ error: 'Invalid status.' }, { status: 400 })
    const saved = await updateTask(db, ctx, task, { ...clean.task, ...(status ? { status: status as 'open' | 'done' | 'cancelled' } : {}) })
    return NextResponse.json({ task: saved })
  } catch (err) {
    return taskErrorResponse(err) ?? toErrorResponse(err)
  }
}

export async function DELETE(_request: Request, { params }: Params) {
  try {
    const { ctx, db, task } = await load((await params).id)
    if (!task) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    if (ctx.role === 'viewer') return NextResponse.json({ error: 'Viewers cannot change tasks.' }, { status: 403 })
    await deleteTask(db, ctx, task)
    return NextResponse.json({ ok: true })
  } catch (err) {
    return taskErrorResponse(err) ?? toErrorResponse(err)
  }
}
