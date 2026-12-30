import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { LEAD_SOURCES } from '@/lib/leads/core'
import { PERMISSIONS, PERMISSION_GROUPS } from '@/lib/auth/permissions'

// Keys built at run time (t(`sources.${s}`)) aren't seen by the parity test, and a lost one
// renders as an error. Check every value those lists can produce, in every language.
const LOCALES = ['en', 'es', 'pt', 'ko']
const at = (o: unknown, path: string) => path.split('.').reduce<unknown>((n, k) => (n && typeof n === 'object' ? (n as Record<string, unknown>)[k] : undefined), o)

describe.each(LOCALES)('dynamic message keys (%s)', (lang) => {
  const m = JSON.parse(readFileSync(join(process.cwd(), 'messages', `${lang}.json`), 'utf8'))
  it('has every lead source', () => {
    for (const s of LEAD_SOURCES) {
      expect(at(m, `Leads.sources.${s}`), `Leads.sources.${s}`).toEqual(expect.any(String))
      expect(at(m, `Filters.src.${s}`), `Filters.src.${s}`).toEqual(expect.any(String))
    }
  })
  it('has every permission and group on the Roles screen', () => {
    for (const p of PERMISSIONS.filter((x) => !x.startsWith('page.'))) {
      const k = p.replace('.', '_')
      expect(at(m, `Roles.perm.${k}`), `Roles.perm.${k}`).toEqual(expect.any(String))
      expect(at(m, `Roles.permHint.${k}`), `Roles.permHint.${k}`).toEqual(expect.any(String))
    }
    for (const g of PERMISSION_GROUPS) expect(at(m, `Roles.group.${g.key}`), `Roles.group.${g.key}`).toEqual(expect.any(String))
  })
})
