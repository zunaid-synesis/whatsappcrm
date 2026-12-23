import { describe, expect, it, vi } from 'vitest'

vi.mock('./config', () => ({
  findMessengerConfigByPage: vi.fn(async (_db: unknown, pageId: string) =>
    pageId === 'P' ? { account_id: 'acc' } : null,
  ),
}))

import { applyMessengerReceipt } from './receipts'
import type { MessengerReceipt } from './events'

/** Records the filters of the messages update. */
function fakeDb() {
  const calls: { method: string; args: unknown[] }[] = []
  const chain = (result: unknown) => {
    const c: Record<string, unknown> = {}
    for (const m of ['select', 'eq', 'in', 'lte', 'update']) {
      c[m] = (...args: unknown[]) => {
        calls.push({ method: m, args })
        return c
      }
    }
    c.maybeSingle = async () => result
    c.then = (resolve: (v: unknown) => void) => resolve(result)
    return c
  }
  const db = {
    from(table: string) {
      if (table === 'contacts') return chain({ data: { id: 'c1' } })
      if (table === 'conversations') return chain({ data: [{ id: 'conv1' }] })
      if (table === 'messages') return chain({ data: [{ id: 'a' }, { id: 'b' }], error: null })
      throw new Error(table)
    },
  }
  return { db, calls }
}

const receipt = (over: Partial<MessengerReceipt> = {}): MessengerReceipt => ({
  pageId: 'P',
  psid: 'U',
  status: 'read',
  watermark: '2026-12-23T10:00:00.000Z',
  mids: [],
  ...over,
})

describe('applyMessengerReceipt', () => {
  it('moves our outbound messages up to the watermark forward only', async () => {
    const { db, calls } = fakeDb()
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(await applyMessengerReceipt(db as any, receipt())).toBe(2)
    const find = (m: string, first: unknown) =>
      calls.find((c) => c.method === m && c.args[0] === first)?.args
    expect(find('update', calls.find((c) => c.method === 'update')?.args[0])).toEqual([
      { status: 'read' },
    ])
    expect(find('in', 'conversation_id')).toEqual(['conversation_id', ['conv1']])
    expect(find('in', 'sender_type')).toEqual(['sender_type', ['agent', 'bot']])
    // Only statuses that can advance to "read": never downgrades or un-fails.
    expect(find('in', 'status')).toEqual(['status', ['sending', 'sent', 'delivered']])
    expect(find('lte', 'created_at')).toEqual(['created_at', '2026-12-23T10:00:02.000Z'])
  })

  it('ignores receipts for a Page that is not connected', async () => {
    const { db, calls } = fakeDb()
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(await applyMessengerReceipt(db as any, receipt({ pageId: 'other' }))).toBe(0)
    expect(calls).toEqual([])
  })
})
