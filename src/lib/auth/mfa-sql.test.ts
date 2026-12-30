// @vitest-environment node
/** Migration 114 on PGlite: a password-only session can't read data once a second step is set up or required. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { beforeAll, describe, expect, it } from 'vitest'

const read = (f: string) => readFileSync(join(process.cwd(), 'supabase/migrations', f), 'utf8')
const A = '00000000-0000-0000-0000-0000000000a1'
const B = '00000000-0000-0000-0000-0000000000b2'
const ACC = '00000000-0000-0000-0000-00000000acc0'
const ACC2 = '00000000-0000-0000-0000-00000000acc2'
const STUB = `
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE SCHEMA auth; CREATE TABLE auth.users (id UUID PRIMARY KEY);
CREATE FUNCTION auth.uid() RETURNS UUID LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid', true), '')::uuid $$;
CREATE FUNCTION auth.jwt() RETURNS JSONB LANGUAGE sql STABLE AS $$ SELECT jsonb_build_object('aal', nullif(current_setting('test.aal', true), '')) $$;
CREATE TABLE auth.mfa_factors (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), user_id UUID, status TEXT);
GRANT USAGE ON SCHEMA auth TO authenticated; GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA auth TO authenticated;
CREATE TYPE account_role_enum AS ENUM ('owner', 'admin', 'agent', 'viewer');
CREATE TABLE accounts (id UUID PRIMARY KEY);
CREATE TABLE account_roles (id UUID PRIMARY KEY, permissions TEXT[]);
CREATE TABLE profiles (user_id UUID PRIMARY KEY, account_id UUID, account_role account_role_enum, custom_role_id UUID);
`
let db: PGlite
async function as(uid: string, aal: string, sql: string): Promise<unknown> {
  await db.exec(`SET test.uid = '${uid}'; SET test.aal = '${aal}'; SET ROLE authenticated;`)
  try {
    return Object.values((await db.query<Record<string, unknown>>(sql)).rows[0])[0]
  } finally {
    await db.exec(`RESET ROLE;`)
  }
}

beforeAll(async () => {
  db = new PGlite()
  await db.exec(STUB)
  await db.query(`INSERT INTO auth.users VALUES ($1), ($2)`, [A, B])
  await db.query(`INSERT INTO accounts VALUES ($1), ($2)`, [ACC, ACC2])
  await db.query(`INSERT INTO profiles VALUES ($1, $3, 'agent', null), ($2, $4, 'admin', null)`, [A, B, ACC, ACC2])
  await db.exec(read('114_two_step_sign_in.sql'))
})

describe('migration 114', () => {
  it('without a second step nothing changes', async () => {
    expect(await as(A, 'aal1', `SELECT is_account_member('${ACC}')`)).toBe(true)
    expect(await as(B, 'aal1', `SELECT has_permission('${ACC2}', 'leads.view')`)).toBe(true)
  })
  it('once set up, a password-only session is refused until the second step', async () => {
    await db.query(`INSERT INTO auth.mfa_factors (user_id, status) VALUES ($1, 'verified')`, [A])
    expect(await as(A, 'aal1', `SELECT is_account_member('${ACC}')`)).toBe(false)
    expect(await as(A, 'aal2', `SELECT is_account_member('${ACC}')`)).toBe(true)
  })
  it('an account can require it for everyone; half-finished setups do not count', async () => {
    await db.query(`UPDATE accounts SET require_mfa = true WHERE id = $1`, [ACC2])
    await db.query(`INSERT INTO auth.mfa_factors (user_id, status) VALUES ($1, 'unverified')`, [B])
    expect(await as(B, 'aal1', `SELECT has_permission('${ACC2}', 'leads.view')`)).toBe(false)
    expect(await as(B, 'aal2', `SELECT has_permission('${ACC2}', 'leads.view')`)).toBe(true)
  })
  it('server jobs (no signed-in user) are not affected', async () => {
    expect((await db.query<{ ok: boolean }>(`SELECT public.mfa_satisfied('${ACC2}') AS ok`)).rows[0].ok).toBe(true)
  })
})
