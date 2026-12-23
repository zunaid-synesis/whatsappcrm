import { describe, it, expect } from 'vitest'
import { brandMessages, brandText } from './brand'

describe('brandText', () => {
  it('replaces the stock product name and title', () => {
    expect(brandText('Join Team on wacrm using this link', 'Acme Inbox')).toBe(
      'Join Team on Acme Inbox using this link',
    )
    expect(brandText('Get started with CRM Template for WhatsApp', 'Acme')).toBe('Get started with Acme')
  })

  it('leaves text alone with the default name and does not touch partial words', () => {
    expect(brandText('wacrm rocks', 'wacrm')).toBe('wacrm rocks')
    expect(brandText('X-Wacrm-Signature and mywacrmx', 'Acme')).toBe('X-Wacrm-Signature and mywacrmx')
  })

  it('treats $ in the name literally', () => {
    expect(brandText('on wacrm', 'Cash$Flow')).toBe('on Cash$Flow')
  })
})

describe('brandMessages', () => {
  it('rewrites nested string values but not keys or placeholders', () => {
    const out = brandMessages(
      { wacrm: { title: 'CRM Template for WhatsApp', msg: 'Join {accountName} on wacrm' }, n: 1 },
      'Acme',
    )
    expect(out).toEqual({ wacrm: { title: 'Acme', msg: 'Join {accountName} on Acme' }, n: 1 })
  })
})
