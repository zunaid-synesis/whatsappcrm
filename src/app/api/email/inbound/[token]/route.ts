import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { checkRateLimit } from '@/lib/rate-limit'
import { receiveInbound, type InboundFields } from '@/lib/email/server'

export const maxDuration = 30

const FIELDS: (keyof InboundFields)[] = ['from', 'to', 'cc', 'subject', 'text', 'html', 'headers', 'attachments', 'envelope']

// SendGrid Inbound Parse posts each received email here (multipart form).
// The token in the URL picks the account; an unknown token is a 404.
export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  if (!/^[\w-]{20,80}$/.test(token)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const limit = checkRateLimit(`email-inbound:${token}`, { limit: 300, windowMs: 60_000 })
  if (!limit.success) return NextResponse.json({ error: 'Too many requests' }, { status: 429 })

  let form: FormData
  try {
    form = await request.formData()
  } catch {
    return NextResponse.json({ error: 'Expected a multipart form' }, { status: 400 })
  }
  const fields: InboundFields = {}
  for (const key of FIELDS) {
    const v = form.get(key)
    if (typeof v === 'string') fields[key] = v
  }
  try {
    const result = await receiveInbound(supabaseAdmin(), token, fields)
    if (!result) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    return NextResponse.json({ status: result.status })
  } catch (err) {
    // 5xx makes SendGrid retry later.
    console.error('[email] inbound failed:', (err as Error).message)
    return NextResponse.json({ error: 'Could not save the email' }, { status: 500 })
  }
}
