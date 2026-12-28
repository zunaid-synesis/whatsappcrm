import { describe, expect, it } from 'vitest'
import { cleanRoleInput, effectivePermissions, hasPermission, PERMISSIONS, PERMISSION_GROUPS } from './permissions'
import { canEditLead, canSetOwner } from '@/lib/leads/access'

describe('permissions', () => {
  it('every permission is in exactly one group', () => {
    const grouped = PERMISSION_GROUPS.flatMap((g) => g.permissions)
    expect([...grouped].sort()).toEqual([...PERMISSIONS].sort())
  })

  it('owners and admins have everything; others only their list', () => {
    expect(effectivePermissions('owner', [])).toEqual([...PERMISSIONS])
    expect(effectivePermissions('admin', null)).toEqual([...PERMISSIONS])
    expect(effectivePermissions('agent', ['leads.assign', 'nonsense'])).toEqual(['leads.assign'])
    expect(hasPermission('viewer', ['calls.qa'], 'calls.qa')).toBe(true)
    expect(hasPermission('agent', [], 'calls.qa')).toBe(false)
  })

  it('cleans a new role', () => {
    expect(cleanRoleInput({ name: '  QA   lead ', base_role: 'agent', permissions: ['calls.qa', 'calls.qa'] })).toEqual({
      input: { name: 'QA lead', description: null, base_role: 'agent', permissions: ['calls.qa'] },
    })
    expect(cleanRoleInput({ name: 'Boss', base_role: 'admin', permissions: [] })).toMatchObject({ input: { permissions: [...PERMISSIONS] } })
  })

  it('refuses bad roles', () => {
    expect(cleanRoleInput({ name: '', base_role: 'agent', permissions: [] })).toHaveProperty('error')
    expect(cleanRoleInput({ name: 'Owner', base_role: 'agent', permissions: [] })).toHaveProperty('error')
    expect(cleanRoleInput({ name: 'X', base_role: 'owner', permissions: [] })).toHaveProperty('error')
    expect(cleanRoleInput({ name: 'X', base_role: 'agent', permissions: ['delete.everything'] })).toHaveProperty('error')
    expect(cleanRoleInput({ name: 'x'.repeat(41), base_role: 'agent', permissions: [] })).toHaveProperty('error')
  })

  it('a partial update keeps left-out fields out', () => {
    expect(cleanRoleInput({ permissions: ['leads.filter'] }, true)).toEqual({ input: { permissions: ['leads.filter'] } })
  })

  it('team leads (leads.assign) can assign and edit any lead; agents cannot', () => {
    expect(canSetOwner('agent', 'me', 'a', 'b')).toBe(false)
    expect(canSetOwner('agent', 'me', 'a', 'b', true)).toBe(true)
    expect(canSetOwner('viewer', 'me', 'a', 'b', true)).toBe(false)
    expect(canEditLead('agent', 'me', 'other', true)).toBe(true)
    expect(canEditLead('viewer', 'me', 'other', true)).toBe(false)
  })
})
