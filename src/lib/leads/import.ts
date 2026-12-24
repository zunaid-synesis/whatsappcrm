/**
 * Lead import from a spreadsheet (Excel or CSV): read the grid, guess
 * which column is which, turn rows into lead inputs. Pure functions;
 * the browser reads the file, the server cleans each row again.
 */

export type ColumnTarget = 'name' | 'first_name' | 'last_name' | 'phone' | 'email' | 'company' | 'value' | 'answer' | 'skip'

export const COLUMN_TARGETS: ColumnTarget[] = ['name', 'first_name', 'last_name', 'phone', 'email', 'company', 'value', 'answer', 'skip']

/** Parse CSV text (comma, semicolon or tab; quoted fields with newlines). */
export function parseCsvGrid(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, '')
  const firstLine = src.slice(0, src.search(/\r?\n|$/))
  const counts = { ',': 0, ';': 0, '\t': 0 } as Record<string, number>
  let inQ = false
  for (const ch of firstLine) {
    if (ch === '"') inQ = !inQ
    else if (!inQ && ch in counts) counts[ch]++
  }
  const delim = (Object.entries(counts).sort((a, b) => b[1] - a[1])[0][1] > 0 ? Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0] : ',') as string

  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"'
          i++
        } else quoted = false
      } else cell += ch
      continue
    }
    if (ch === '"' && cell === '') quoted = true
    else if (ch === delim) {
      row.push(cell)
      cell = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else cell += ch
  }
  if (cell !== '' || row.length) {
    row.push(cell)
    rows.push(row)
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''))
}

/** Excel cell values (string, number, boolean, Date) to text. */
export function cellText(v: unknown): string {
  if (v === null || v === undefined) return ''
  if (v instanceof Date) return Number.isFinite(v.getTime()) ? v.toISOString().slice(0, 10) : ''
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(v)
  return String(v).trim()
}

const norm = (h: string) => h.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

const GUESSES: [ColumnTarget, RegExp][] = [
  ['first_name', /^(first name|firstname|given name|fname)$/],
  ['last_name', /^(last name|lastname|surname|family name|lname)$/],
  ['name', /^(name|full name|fullname|contact name|customer name|lead name|client name)$/],
  ['phone', /(phone|mobile|whatsapp|cell|contact number|tel)/],
  ['email', /(e ?mail)/],
  ['company', /^(company|company name|business|business name|organisation|organization|org)$/],
  ['value', /^(value|amount|budget|deal value|price)$/],
]

/**
 * Facebook lead exports carry technical columns nobody needs on a lead
 * (ids, ad and campaign ids, platform, organic flag).
 */
const TECHNICAL = /^(id|created time|ad id|adset id|campaign id|form id|is organic|platform|lead status|inbox url)$/

export function guessMapping(headers: string[]): ColumnTarget[] {
  const used = new Set<ColumnTarget>()
  return headers.map((h) => {
    const n = norm(h)
    for (const [target, re] of GUESSES) {
      if (!used.has(target) && re.test(n)) {
        used.add(target)
        return target
      }
    }
    if (!n || TECHNICAL.test(n)) return 'skip'
    return 'answer'
  })
}

export interface ImportRow {
  name: string | null
  phone: string | null
  email: string | null
  company: string | null
  value: string | null
  answers: Record<string, string>
}

/** Turn grid rows (without the header) into lead inputs by the mapping. */
export function buildRows(headers: string[], rows: string[][], mapping: ColumnTarget[]): ImportRow[] {
  return rows.map((r) => {
    const out: ImportRow = { name: null, phone: null, email: null, company: null, value: null, answers: {} }
    let first = ''
    let last = ''
    mapping.forEach((target, i) => {
      const v = (r[i] ?? '').trim()
      if (!v) return
      switch (target) {
        case 'first_name':
          first = v
          break
        case 'last_name':
          last = v
          break
        case 'name':
        case 'phone':
        case 'email':
        case 'company':
        case 'value':
          // Facebook prefixes phone numbers with "p:" in some exports.
          out[target] = target === 'phone' ? v.replace(/^p:\s*/i, '') : v
          break
        case 'answer':
          out.answers[(headers[i] || `Column ${i + 1}`).trim().slice(0, 100)] = v.slice(0, 2000)
          break
      }
    })
    if (!out.name && (first || last)) out.name = `${first} ${last}`.trim()
    return out
  })
}

/** Quick check used for the preview (the server checks again). */
export function rowProblem(r: ImportRow): 'no_contact' | null {
  const digits = (r.phone ?? '').replace(/\D/g, '')
  const email = r.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(r.email)
  return digits.length >= 6 || email ? null : 'no_contact'
}
