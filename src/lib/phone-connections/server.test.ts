import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/ai/admin-client', () => ({ supabaseAdmin: () => ({}) }))
vi.mock('@/lib/auth/account', () => ({ getCurrentAccount: vi.fn(), ForbiddenError: class extends Error {} }))

import { assertCanManage } from './server'
import type { PermissionContext } from '@/lib/auth/permissions-server'

const people: Record<string, string> = { me: 'agent', other: 'agent', boss: 'owner' }
function fakeDb(selfSetup: boolean) {
  return {
    from(table: string) {
      const filters: Record<string, string> = {}
      const q = {
        select: () => q,
        eq: (c: string, v: string) => ((filters[c] = v), q),
        maybeSingle: async () => {
          if (table === 'profiles') return { data: people[filters.user_id] ? { user_id: filters.user_id, account_role: people[filters.user_id] } : null }
          if (table === 'account_calling') return { data: { self_setup: selfSetup } }
          return { data: null }
        },
      }
      return q
    },
  } as never
}
const ctx = (role: string, permissions: string[] = []) => ({ accountId: 'acc', userId: 'me', role, permissions }) as unknown as PermissionContext

describe('assertCanManage', () => {
  it('your own: allowed while people set up their own', async () => {
    await expect(assertCanManage(fakeDb(true), ctx('agent'), 'me')).resolves.toBeUndefined()
    await expect(assertCanManage(fakeDb(false), ctx('agent'), 'me')).rejects.toThrow(/team lead/)
    await expect(assertCanManage(fakeDb(false), ctx('agent', ['phone.manage_others']), 'me')).resolves.toBeUndefined()
  })
  it("someone else's: only with phone.manage_others", async () => {
    await expect(assertCanManage(fakeDb(true), ctx('agent'), 'other')).rejects.toThrow(/other people/)
    await expect(assertCanManage(fakeDb(true), ctx('agent', ['phone.manage_others']), 'other')).resolves.toBeUndefined()
  })
  it("a team lead can't change the owner's; an admin can", async () => {
    await expect(assertCanManage(fakeDb(true), ctx('agent', ['phone.manage_others']), 'boss')).rejects.toThrow(/owner/)
    await expect(assertCanManage(fakeDb(true), ctx('admin', ['phone.manage_others']), 'boss')).resolves.toBeUndefined()
  })
  it('not a member: not found', async () => {
    await expect(assertCanManage(fakeDb(true), ctx('admin', ['phone.manage_others']), 'stranger')).rejects.toThrow(/member/)
  })
})
