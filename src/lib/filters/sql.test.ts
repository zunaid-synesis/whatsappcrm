// @vitest-environment node
/** Migration 102 on PGlite: saved filters are private unless shared, and shared ones need filter permission. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { beforeAll, describe, expect, it } from 'vitest'

const MIGRATION = readFileSync(join(process.cwd(), 'supabase/migrations/102_saved_filters.sql'), 'utf8')
const A = '00000000-0000-0000-0000-0000000000a1'
const B = '00000000-0000-0000-0000-0000000000b2'
const C = '00000000-0000-0000-0000-0000000000c3'
const ACC = '00000000-0000-0000-0000-00000000acc0'
const STUB = `
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE SCHEMA auth; CREATE TABLE auth.users (id UUID PRIMARY KEY);
CREATE FUNCTION auth.uid() RETURNS UUID LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth TO authenticated; GRANT EXECUTE ON FUNCTION auth.uid() TO authenticated;
CREATE TABLE perms (user_id UUID, perm TEXT);
CREATE FUNCTION is_account_member(UUID) RETURNS BOOLEAN LANGUAGE sql STABLE AS $$ SELECT auth.uid() IS NOT NULL $$;
CREATE FUNCTION has_permission(UUID, TEXT) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT EXISTS (SELECT 1 FROM perms WHERE user_id = auth.uid() AND perm = $2) $$;
CREATE TABLE accounts (id UUID PRIMARY KEY);
`
let db: PGlite
async function as<T>(uid: string, sql: string): Promise<T[]> {
  await db.exec(`SET test.uid = '${uid}'; SET ROLE authenticated;`)
  try {
    return (await db.query<T>(sql)).rows
  } finally {
    await db.exec(`RESET ROLE;`)
  }
}

beforeAll(async () => {
  db = new PGlite()
  await db.exec(STUB)
  await db.query(`INSERT INTO auth.users VALUES ($1), ($2), ($3)`, [A, B, C])
  await db.query(`INSERT INTO accounts VALUES ($1)`, [ACC])
  await db.query(`INSERT INTO perms VALUES ($1, 'leads.filter'), ($2, 'leads.filter')`, [A, B])
  await db.exec(MIGRATION)
  await db.query(`INSERT INTO saved_filters (account_id, owner_id, name, definition, shared) VALUES ($1, $2, 'Mine', '{}', false), ($1, $2, 'Team', '{}', true)`, [ACC, A])
})

describe('migration 102', () => {
  it('owners see theirs; teammates with filters see shared ones; others see none', async () => {
    expect((await as<{ name: string }>(A, `SELECT name FROM saved_filters ORDER BY name`)).map((r) => r.name)).toEqual(['Mine', 'Team'])
    expect((await as<{ name: string }>(B, `SELECT name FROM saved_filters`)).map((r) => r.name)).toEqual(['Team'])
    expect(await as(C, `SELECT name FROM saved_filters`)).toHaveLength(0)
  })
  it('members cannot write directly; names are checked', async () => {
    await expect(as(A, `INSERT INTO saved_filters (account_id, owner_id, name, definition) VALUES ('${ACC}', '${A}', 'x', '{}')`)).rejects.toThrow(/permission/i)
    await expect(db.query(`INSERT INTO saved_filters (account_id, name, definition) VALUES ($1, '  ', '{}')`, [ACC])).rejects.toThrow(/check/i)
    await expect(db.query(`INSERT INTO saved_filters (account_id, name, definition) VALUES ($1, 'x', '[]')`, [ACC])).rejects.toThrow(/check/i)
  })
})
