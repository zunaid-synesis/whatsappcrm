import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/ai/admin-client', () => ({ supabaseAdmin: () => ({}) }))
vi.mock('@/lib/whatsapp/encryption', () => ({ decrypt: (s: string) => s, encrypt: (s: string) => s }))

import { profileFor } from './server'
import { normalizeMixpanel } from './core'

const cfg = normalizeMixpanel({ match_mode: 'profile_property', match: [{ field: 'phone', property: '$phone' }, { field: 'email', property: '$email' }] })
const lead = (phone: string | null, email: string | null) => ({ id: 'l', phone, email, app_user_id: null })

describe('profileFor', () => {
  const profiles = [
    { distinct_id: 'p', properties: { $phone: '01712345678', $email: 'other@x.com' } },
    { distinct_id: 'e', properties: { $email: 'Ana@X.com' } },
  ]
  it('tries phone first, in any format', () => {
    expect(profileFor(lead('+8801712345678', 'ana@x.com'), profiles, cfg, 'BD')?.distinct_id).toBe('p')
  })
  it('falls back to email when the phone finds nobody', () => {
    expect(profileFor(lead('+8801999999999', 'ana@x.com'), profiles, cfg, 'BD')?.distinct_id).toBe('e')
    expect(profileFor(lead(null, 'ana@x.com'), profiles, cfg, 'BD')?.distinct_id).toBe('e')
  })
  it('skips a value two profiles share', () => {
    const twins = [...profiles, { distinct_id: 'p2', properties: { $phone: '8801712345678' } }]
    expect(profileFor(lead('+8801712345678', null), twins, cfg, 'BD')).toBeNull()
  })
  it('email only, when only email is chosen', () => {
    const emailOnly = normalizeMixpanel({ match_mode: 'profile_property', match: [{ field: 'email', property: '$email' }] })
    expect(profileFor(lead('+8801712345678', null), profiles, emailOnly, 'BD')).toBeNull()
  })
  it('user-id mode compares the distinct_id', () => {
    const byId = normalizeMixpanel({ match_mode: 'distinct_id', match: [{ field: 'email' }] })
    expect(profileFor(lead(null, 'X@Y.com'), [{ distinct_id: 'x@y.com', properties: {} }], byId, 'BD')?.distinct_id).toBe('x@y.com')
  })
})
