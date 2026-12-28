import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { checkChatMessage, checkRecord, checkRecords } from './server'

// A database that fails on every call.
const broken = { from: () => { throw new Error('database down') }, rpc: () => { throw new Error('database down') } } as unknown as SupabaseClient

describe('a failed duplicate check never blocks saving', () => {
  it('checkRecord returns 0 instead of throwing', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await expect(checkRecord(broken, 'acc', 'contact', 'id')).resolves.toBe(0)
    await expect(checkRecords(broken, 'acc', 'lead', ['a', 'b'])).resolves.toBe(0)
    log.mockRestore()
  })

  it('checkChatMessage returns 0 instead of throwing', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await expect(checkChatMessage(broken, { accountId: 'acc', contactId: 'c', text: 'call 01712345678' })).resolves.toBe(0)
    log.mockRestore()
  })

  it('skips messages with no number or email without touching the database', async () => {
    const from = vi.fn()
    await expect(checkChatMessage({ from } as unknown as SupabaseClient, { accountId: 'acc', contactId: 'c', text: 'hello there' })).resolves.toBe(0)
    expect(from).not.toHaveBeenCalled()
  })
})
