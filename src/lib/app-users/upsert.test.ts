import { describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { upsertAppUsers, type UserIndex } from './server'
import type { AppUserInput } from './core'

function fakeDb() {
  const calls: Record<string, unknown>[][] = []
  const db = {
    from: () => ({
      upsert: (rows: Record<string, unknown>[]) => {
        calls.push(rows)
        return { select: async () => ({ data: rows.map((r, i) => ({ id: `id-${String(r.external_id)}-${i}`, external_id: r.external_id, email: r.email, signed_up_at: r.signed_up_at ?? null })), error: null }) }
      },
    }),
  }
  return { db: db as unknown as SupabaseClient, calls }
}
const user = (external_id: string, signed_up_at: string | null): AppUserInput => ({ external_id, name: null, email: `${external_id}@x.com`, phone: null, signed_up_at, last_seen_at: null, properties: {} })

describe('saving app users', () => {
  it('never wipes a sign-up time and keeps the earliest one', async () => {
    const { db, calls } = fakeDb()
    const index: UserIndex = { byExt: new Map([['a', { id: '1', signed_up_at: '2026-01-01T00:00:00.000Z' }]]), byEmail: new Map() }
    await upsertAppUsers(db, 'acc', 'mixpanel', [user('a', '2026-06-01T00:00:00.000Z'), user('b', null)], index)
    // Rows with a time and rows without go separately; the second leaves the column out.
    expect(calls).toHaveLength(2)
    expect(calls[0][0]).toMatchObject({ external_id: 'a', signed_up_at: '2026-01-01T00:00:00.000Z' })
    expect('signed_up_at' in calls[1][0]).toBe(false)
    // New people join the index (for event and email lookups in the same run).
    expect(index.byExt.has('b')).toBe(true)
    expect(index.byEmail.get('b@x.com')).toBe('b')
  })
})

describe('rows the firewall blocks', () => {
  it('finds the blocked rows, saves them without extra properties, and saves the rest', async () => {
    const { writeRows, blockedRows } = await import('./server')
    blockedRows.stripped = 0
    blockedRows.skipped = 0
    const page = '<!DOCTYPE html><title>Attention Required! | Cloudflare</title>'
    const rows = Array.from({ length: 10 }, (_, i) => ({ id: i, properties: i === 3 ? { name: '<script>x</script>' } : i === 7 ? { bad: true } : {} }))
    let calls = 0
    const saved = await writeRows(rows, 5, async (batch) => {
      calls++
      const blocked = batch.some((r) => JSON.stringify(r).includes('<script') || r.id === 7)
      return blocked ? { data: null, error: { message: page } } : { data: batch.map((r) => r.id), error: null }
    })
    expect(saved.sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 8, 9])
    expect(blockedRows).toEqual({ stripped: 1, skipped: 1 })
    expect(calls).toBeLessThan(20)
  })

  it('stops on a real database error', async () => {
    const { writeRows } = await import('./server')
    await expect(writeRows([{ id: 1 }], 5, async () => ({ data: null, error: { message: 'duplicate key' } }))).rejects.toMatchObject({ message: 'duplicate key' })
  })
})
