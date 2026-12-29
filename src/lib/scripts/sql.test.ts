// @vitest-environment node
/** Migration 100 on PGlite: call scripts. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { beforeAll, describe, expect, it } from 'vitest'

const MIGRATION = readFileSync(join(process.cwd(), 'supabase/migrations/100_call_scripts.sql'), 'utf8')
const STUB = `
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE SCHEMA auth; CREATE TABLE auth.users (id UUID PRIMARY KEY);
CREATE FUNCTION auth.uid() RETURNS UUID LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth TO authenticated; GRANT EXECUTE ON FUNCTION auth.uid() TO authenticated;
CREATE FUNCTION is_account_member(UUID) RETURNS BOOLEAN LANGUAGE sql STABLE AS $$ SELECT auth.uid() IS NOT NULL $$;
CREATE TABLE accounts (id UUID PRIMARY KEY DEFAULT gen_random_uuid());
CREATE TABLE lead_stages (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), account_id UUID);
`
let db: PGlite
let acc: string

beforeAll(async () => {
  db = new PGlite()
  await db.exec(STUB)
  await db.exec(MIGRATION)
  acc = (await db.query<{ id: string }>(`INSERT INTO accounts DEFAULT VALUES RETURNING id`)).rows[0].id
})

describe('migration 100', () => {
  it('stores a script and checks its fields', async () => {
    await db.query(`INSERT INTO call_scripts (account_id, name, body, source) VALUES ($1, 'First call', 'Hi {{first_name}}', 'facebook')`, [acc])
    await expect(db.query(`INSERT INTO call_scripts (account_id, name, body) VALUES ($1, '  ', 'x')`, [acc])).rejects.toThrow(/check/i)
    await expect(db.query(`INSERT INTO call_scripts (account_id, name, body, source) VALUES ($1, 'x', 'x', 'tiktok')`, [acc])).rejects.toThrow(/check/i)
  })
  it('deleting a stage keeps its scripts, for any stage', async () => {
    const st = (await db.query<{ id: string }>(`INSERT INTO lead_stages (account_id) VALUES ($1) RETURNING id`, [acc])).rows[0].id
    await db.query(`INSERT INTO call_scripts (account_id, name, body, stage_id) VALUES ($1, 'Stage', 'x', $2)`, [acc, st])
    await db.query(`DELETE FROM lead_stages WHERE id = $1`, [st])
    expect((await db.query<{ stage_id: string | null }>(`SELECT stage_id FROM call_scripts WHERE name = 'Stage'`)).rows[0].stage_id).toBeNull()
  })
  it('members read scripts but cannot write them directly', async () => {
    await db.exec(`SET test.uid = '00000000-0000-0000-0000-000000000001'; SET ROLE authenticated;`)
    try {
      expect((await db.query(`SELECT 1 FROM call_scripts`)).rows.length).toBe(2)
      await expect(db.query(`INSERT INTO call_scripts (account_id, name, body) VALUES ('${acc}', 'x', 'x')`)).rejects.toThrow(/permission/i)
    } finally {
      await db.exec(`RESET ROLE;`)
    }
  })
})
