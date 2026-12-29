import { NextResponse } from 'next/server'
import { TaskError } from '@/lib/tasks/server'

export function taskErrorResponse(err: unknown): NextResponse | null {
  return err instanceof TaskError ? NextResponse.json({ error: err.message }, { status: err.status }) : null
}
