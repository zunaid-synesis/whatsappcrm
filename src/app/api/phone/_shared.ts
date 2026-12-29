import { NextResponse } from 'next/server'
import { ConnectionError } from '@/lib/phone-connections/server'

export function connectionErrorResponse(err: unknown): NextResponse | null {
  return err instanceof ConnectionError ? NextResponse.json({ error: err.message }, { status: err.status }) : null
}
