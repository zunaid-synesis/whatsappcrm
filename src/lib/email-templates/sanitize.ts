/** Email HTML made safe to send: no scripts, forms, frames, event handlers or javascript: links. Server-only. */

import sanitizeHtml from 'sanitize-html'

const TAGS = [
  'html', 'head', 'body', 'meta', 'title', 'style',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'caption', 'colgroup', 'col', 'center',
  'div', 'span', 'p', 'br', 'hr', 'a', 'img', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'strong', 'b', 'em', 'i', 'u', 's', 'small', 'sup', 'sub', 'blockquote', 'pre', 'code',
  'ul', 'ol', 'li', 'font', 'section', 'header', 'footer', 'article', 'figure', 'figcaption',
]
const COMMON = ['style', 'class', 'id', 'align', 'valign', 'width', 'height', 'bgcolor', 'color', 'dir', 'lang', 'title', 'role']

const OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: TAGS,
  allowedAttributes: {
    '*': COMMON,
    a: [...COMMON, 'href', 'target', 'rel', 'name'],
    img: [...COMMON, 'src', 'alt', 'border'],
    table: [...COMMON, 'cellpadding', 'cellspacing', 'border', 'background', 'summary'],
    td: [...COMMON, 'colspan', 'rowspan', 'background', 'nowrap'],
    th: [...COMMON, 'colspan', 'rowspan', 'background', 'scope'],
    col: [...COMMON, 'span'],
    meta: ['charset', 'name', 'content', 'http-equiv'],
    font: [...COMMON, 'face', 'size'],
    html: ['lang', 'dir', 'xmlns'],
    ol: [...COMMON, 'start', 'type'],
  },
  allowedSchemes: ['http', 'https', 'mailto', 'tel'],
  allowedSchemesByTag: { img: ['https', 'cid'] },
  allowedSchemesAppliedToAttributes: ['href', 'src', 'background'],
  allowProtocolRelative: false,
  // Email clients need <style> for phone layouts; it never reaches a page that runs scripts.
  allowVulnerableTags: true,
  disallowedTagsMode: 'discard',
  nonTextTags: ['script', 'textarea', 'option', 'noscript', 'iframe', 'object', 'embed', 'form'],
  transformTags: {
    a: (tag, attribs) => ({ tagName: 'a', attribs: { ...attribs, ...(attribs.target === '_blank' ? { rel: 'noopener noreferrer' } : {}) } }),
  },
}

const BAD_CSS = /expression\s*\(|javascript:|vbscript:|-moz-binding|behavior\s*:|@import/gi

export function sanitizeEmailHtml(html: string): string {
  let out = sanitizeHtml(html, OPTIONS)
  // CSS that runs code in old clients.
  out = out.replace(BAD_CSS, '')
  if (/<html[\s>]/i.test(out) && !/^\s*<!doctype/i.test(out)) out = `<!DOCTYPE html>\n${out}`
  return out
}
