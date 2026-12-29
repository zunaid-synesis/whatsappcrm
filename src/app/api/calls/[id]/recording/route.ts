import { NextResponse } from 'next/server'
import { toErrorResponse } from '@/lib/auth/account'
import { getPermissionContext } from '@/lib/auth/permissions-server'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { hearsRecording, loadCall } from '@/lib/calls/access'
import { recordingLink } from '@/lib/calls/recordings'

const UUID = /^[0-9a-f-]{36}$/i

// Play a call's recording: a short-lived link for the agent who made the call or people with calls.qa.
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await getPermissionContext()
    const { id } = await params
    const db = supabaseAdmin()
    const call = UUID.test(id) ? await loadCall(db, ctx.accountId, id) : null
    if (!call || !hearsRecording(ctx, call)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const url = await recordingLink(db, call)
    if (!url) return NextResponse.json({ error: 'This call has no recording.' }, { status: 404 })
    return NextResponse.json({ url, stored: !!call.recording_path })
  } catch (err) {
    return toErrorResponse(err)
  }
}
