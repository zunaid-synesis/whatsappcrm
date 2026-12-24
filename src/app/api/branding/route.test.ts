import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ role: 'admin' as string, upserts: [] as Record<string, unknown>[] }))

vi.mock('next/server', () => ({
  NextResponse: {
    json: (body: unknown, init?: { status?: number }) => ({ body, status: init?.status ?? 200 }),
  },
}))

vi.mock('@/lib/auth/account', () => {
  class ForbiddenError extends Error {
    status = 403
  }
  return {
    requireRole: async () => {
      if (h.role !== 'admin') throw new ForbiddenError('Requires admin')
      return { accountId: 'acc-1', userId: 'user-1', role: 'admin' }
    },
    toErrorResponse: (err: { status?: number; message: string }) => ({
      body: { error: err.message },
      status: err.status ?? 500,
    }),
  }
})

vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: () => ({ success: true }),
  rateLimitResponse: () => ({ status: 429 }),
  RATE_LIMITS: { send: {} },
}))

vi.mock('@/lib/ai/admin-client', () => ({
  supabaseAdmin: () => ({
    from: () => ({
      upsert: (row: Record<string, unknown>) => {
        h.upserts.push(row)
        return { select: () => ({ single: async () => ({ data: row, error: null }) }) }
      },
    }),
  }),
}))

import { PUT } from './route'

const put = (body: unknown) =>
  PUT(new Request('http://x/api/branding', { method: 'PUT', body: JSON.stringify(body) }))

beforeEach(() => {
  h.role = 'admin'
  h.upserts = []
})

describe('PUT /api/branding', () => {
  it('refuses non-admins', async () => {
    h.role = 'agent'
    const res = (await put({ app_name: 'X' })) as unknown as { status: number }
    expect(res.status).toBe(403)
    expect(h.upserts).toEqual([])
  })

  it('refuses invalid input', async () => {
    const res = (await put({ brand_color: 'blue' })) as unknown as { status: number }
    expect(res.status).toBe(400)
    expect(h.upserts).toEqual([])
  })

  it('saves to the caller’s own workspace only', async () => {
    const res = (await put({ app_name: 'Acme', account_id: 'someone-else', logo_url: 'https://evil' })) as unknown as {
      status: number
    }
    expect(res.status).toBe(200)
    expect(h.upserts[0]).toMatchObject({ account_id: 'acc-1', app_name: 'Acme', updated_by: 'user-1' })
    expect(h.upserts[0]).not.toHaveProperty('logo_url')
  })
})
