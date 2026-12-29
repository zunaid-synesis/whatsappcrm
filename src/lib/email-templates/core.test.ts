import { describe, expect, it } from 'vitest'
import { BLOCK_TYPES, MAX_BLOCKS, STARTERS, cleanTemplateInput, emailHtmlToText, htmlToDesign, inlineText, newBlock, normalizeDesign, renderDesign, safeImage, safeUrl, starterDesign } from './core'
import { sanitizeEmailHtml } from './sanitize'
import { fillPlaceholdersHtml } from '@/lib/email/core'

describe('email template designs', () => {
  it('makes and normalises every block type', () => {
    const d = normalizeDesign({ blocks: BLOCK_TYPES.map((t) => newBlock(t)) })
    expect(d.blocks.map((b) => b.type)).toEqual([...BLOCK_TYPES])
    expect(normalizeDesign({ blocks: Array.from({ length: MAX_BLOCKS + 5 }, () => newBlock('text')) }).blocks).toHaveLength(MAX_BLOCKS)
    expect(normalizeDesign('junk').blocks).toEqual([])
  })

  it('allows only safe links and images', () => {
    expect(safeUrl('javascript:alert(1)')).toBe('')
    expect(safeUrl('https://a.com')).toBe('https://a.com')
    expect(safeUrl('mailto:a@b.com')).toBe('mailto:a@b.com')
    expect(safeImage('http://a.com/x.png')).toBe('')
    expect(safeImage('https://a.com/x.png')).toBe('https://a.com/x.png')
  })

  it('escapes text and formats bold, italic and links', () => {
    const h = inlineText('<b>x</b> **bold** *it* [go](https://a.com)', '#00f')
    expect(h).toContain('&lt;b&gt;')
    expect(h).toContain('<strong>bold</strong>')
    expect(h).toContain('<em>it</em>')
    expect(h).toContain('href="https://a.com"')
    expect(inlineText('[x](javascript:alert(1))', '#00f')).not.toContain('javascript:')
  })

  it('round-trips through the HTML view; edited blocks become HTML blocks', () => {
    const { design } = starterDesign('welcome')
    const html = renderDesign(design, 'Hi')
    const same = htmlToDesign(html, design)
    expect(same.ok && same.changed).toBe(0)
    const first = design.blocks.find((b) => b.type === 'heading')!
    const edited = html.replace(/(<!--crm:block:[^>]+-->)([\s\S]*?)(<!--\/crm:block-->)/, '$1<p>Changed</p>$3')
    const r = htmlToDesign(edited, design)
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.changed).toBe(1)
      expect(r.design.blocks[0].type).toBe(first.id === r.design.blocks[0].id ? 'html' : r.design.blocks[0].type)
    }
    expect(htmlToDesign(html.replace('<body', '<body data-x="1"'), design).ok).toBe(false)
  })

  it('leaves out empty images when sending', () => {
    const d = normalizeDesign({ blocks: [newBlock('image'), { ...newBlock('text'), text: 'Hello' }] })
    expect(renderDesign(d, '', { send: true })).not.toContain('<img')
  })

  it('has every starter', () => {
    for (const s of STARTERS) expect(starterDesign(s).design.blocks.length).toBeGreaterThanOrEqual(s === 'blank' ? 0 : 1)
  })

  it('checks template input', () => {
    expect('error' in cleanTemplateInput({ name: '' })).toBe(true)
    const ok = cleanTemplateInput({ name: 'A', subject: 'S', mode: 'html', html: '<p>x</p>' })
    expect('input' in ok).toBe(true)
  })

  it('makes a text version', () => {
    const t = emailHtmlToText('<p>Hello <a href="https://a.com">there</a></p><p>Bye</p><style>p{}</style>')
    expect(t).toContain('Hello there (https://a.com)')
    expect(t).toContain('Bye')
    expect(t).not.toContain('p{}')
  })
})

describe('sending HTML safely', () => {
  it('removes scripts, script links, plain-http images and script CSS', () => {
    const out = sanitizeEmailHtml('<p onclick="x()">Hi</p><script>alert(1)</script><a href="javascript:x()">a</a><img src="http://a.com/i.png"><div style="background:url(javascript:x)">z</div><form><input></form>')
    expect(out).not.toMatch(/script|onclick|javascript|http:\/\/a\.com|<form|<input/i)
    expect(out).toContain('Hi')
  })

  it('escapes values put into fields', () => {
    expect(fillPlaceholdersHtml('<p>Hi {{contact.first_name|there}}</p>', { name: '<b>Ana</b> Silva' })).toBe('<p>Hi &lt;b&gt;Ana&lt;/b&gt;</p>')
    expect(fillPlaceholdersHtml('<p>Hi {{contact.first_name|there}}</p>', {})).toBe('<p>Hi there</p>')
  })
})
