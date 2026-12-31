import { describe, expect, it } from 'vitest'
import { findDetails } from './chat-details'
import { phoneSpellings } from '@/lib/app-users/contact-match'

const none = { phones: [], emails: [] }

describe('findDetails', () => {
  it('finds an email and a number typed in a chat', async () => {
    const f = await findDetails('my mail is Rahim@Example.com and call me on 01712-345678', none, 'BD')
    expect(f.email).toBe('rahim@example.com')
    expect(f.phone).toBe('+8801712345678')
  })

  it('skips details the person already has', async () => {
    const f = await findDetails('rahim@example.com 01712345678', { phones: ['8801712345678'], emails: ['RAHIM@example.com'] }, 'BD')
    expect(f).toEqual({ email: null, phone: null })
  })

  it('finds nothing in plain text', async () => {
    expect(await findDetails('hello, I want 2 rooms', none, 'BD')).toEqual({ email: null, phone: null })
  })

  it('keeps only what the AI says is the customer own', async () => {
    const judge = async () => new Set(['me@mine.com'])
    const f = await findDetails('mine: me@mine.com, my friend: pal@other.com, 01812345678', none, 'BD', judge)
    expect(f.email).toBe('me@mine.com')
    expect(f.phone).toBeNull()
  })

  it('keeps everything when the AI gives no answer', async () => {
    const f = await findDetails('a@b.co', none, 'BD', async () => null)
    expect(f.email).toBe('a@b.co')
  })
})

describe('phoneSpellings', () => {
  it('covers international, national and + forms', () => {
    const s = phoneSpellings(['+8801712345678'], 'BD')
    expect(s).toEqual(expect.arrayContaining(['8801712345678', '+8801712345678', '01712345678']))
  })
  it('ignores empty numbers', () => {
    expect(phoneSpellings([null, '', undefined], 'BD')).toEqual([])
  })
})
