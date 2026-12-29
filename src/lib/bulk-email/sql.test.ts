// @vitest-environment node
/** Migrations 103 and 104 on PGlite: My day is private; bulk email tables need email.bulk; members can't write. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { beforeAll, describe, expect, it } from 'vitest'

const read = (f: string) => readFileSync(join(process.cwd(), 'supabase/migrations', f), 'utf8')
const A = '00000000-0000-0000-0000-0000000000a1'
const B = '00000000-0000-0000-0000-0000000000b2'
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
CREATE TABLE leads (id UUID PRIMARY KEY);
CREATE TABLE contacts (id UUID PRIMARY KEY);
CREATE TABLE emails (id UUID PRIMARY KEY DEFAULT gen_random_uuid());
CREATE TABLE email_config (account_id UUID PRIMARY KEY);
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
  await db.query(`INSERT INTO auth.users VALUES ($1), ($2)`, [A, B])
  await db.query(`INSERT INTO accounts VALUES ($1)`, [ACC])
  await db.query(`INSERT INTO email_config VALUES ($1)`, [ACC])
  await db.query(`INSERT INTO perms VALUES ($1, 'email.bulk')`, [A])
  await db.exec(read('103_my_day.sql'))
  await db.exec(read('104_bulk_email.sql'))
  await db.query(`INSERT INTO my_day (user_id, day, account_id, summary) VALUES ($1, '2026-12-29', $3, 'A plan'), ($2, '2026-12-29', $3, 'B plan')`, [A, B, ACC])
  const { rows } = await db.query<{ id: string }>(`INSERT INTO email_campaigns (account_id, subject, body) VALUES ($1, 'Hi', 'Hello') RETURNING id`, [ACC])
  await db.query(`INSERT INTO email_campaign_recipients (campaign_id, account_id, email) VALUES ($1, $2, 'a@x.com')`, [rows[0].id, ACC])
  await db.query(`INSERT INTO email_suppressions (account_id, email, reason) VALUES ($1, 'stop@x.com', 'unsubscribed')`, [ACC])
})

describe('migration 103', () => {
  it('each person sees only their own day and cannot write it', async () => {
    expect((await as<{ summary: string }>(A, `SELECT summary FROM my_day`)).map((r) => r.summary)).toEqual(['A plan'])
    await expect(as(A, `UPDATE my_day SET summary = 'x'`)).rejects.toThrow(/permission/i)
  })
})

describe('migration 104', () => {
  it('only people with email.bulk see campaigns, recipients and the do-not-email list', async () => {
    for (const t of ['email_campaigns', 'email_campaign_recipients', 'email_suppressions']) {
      expect(await as(A, `SELECT 1 FROM ${t}`)).toHaveLength(1)
      expect(await as(B, `SELECT 1 FROM ${t}`)).toHaveLength(0)
    }
  })
  it('members cannot write; addresses must be lowercase; limit has a default', async () => {
    await expect(as(A, `INSERT INTO email_suppressions (account_id, email, reason) VALUES ('${ACC}', 'b@x.com', 'manual')`)).rejects.toThrow(/permission/i)
    await expect(db.query(`INSERT INTO email_suppressions (account_id, email, reason) VALUES ($1, 'Up@x.com', 'manual')`, [ACC])).rejects.toThrow(/check/i)
    await expect(db.query(`INSERT INTO email_suppressions (account_id, email, reason) VALUES ($1, 'stop@x.com', 'manual')`, [ACC])).rejects.toThrow(/duplicate|unique/i)
    expect((await db.query<{ daily_limit: number }>(`SELECT daily_limit FROM email_config`)).rows[0].daily_limit).toBe(300)
  })
})
