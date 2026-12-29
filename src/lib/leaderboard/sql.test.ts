// @vitest-environment node
/** Migration 105 on PGlite: members read targets and incentives, never write; one target per metric, period and person. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { beforeAll, describe, expect, it } from 'vitest'

const A = '00000000-0000-0000-0000-0000000000a1'
const ACC = '00000000-0000-0000-0000-00000000acc0'
const STUB = `
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE SCHEMA auth; CREATE TABLE auth.users (id UUID PRIMARY KEY);
CREATE FUNCTION auth.uid() RETURNS UUID LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth TO authenticated; GRANT EXECUTE ON FUNCTION auth.uid() TO authenticated;
CREATE FUNCTION is_account_member(UUID) RETURNS BOOLEAN LANGUAGE sql STABLE AS $$ SELECT auth.uid() IS NOT NULL $$;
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
  await db.query(`INSERT INTO auth.users VALUES ($1)`, [A])
  await db.query(`INSERT INTO accounts VALUES ($1)`, [ACC])
  await db.exec(readFileSync(join(process.cwd(), 'supabase/migrations/105_leaderboard.sql'), 'utf8'))
  await db.query(`INSERT INTO leaderboard_targets (account_id, metric, period, target) VALUES ($1, 'won', 'month', 10)`, [ACC])
  await db.query(`INSERT INTO leaderboard_incentives (account_id, title) VALUES ($1, 'Top seller bonus')`, [ACC])
})

describe('migration 105', () => {
  it('members read but cannot write', async () => {
    expect(await as(A, `SELECT 1 FROM leaderboard_targets`)).toHaveLength(1)
    expect(await as(A, `SELECT 1 FROM leaderboard_incentives`)).toHaveLength(1)
    await expect(as(A, `INSERT INTO leaderboard_incentives (account_id, title) VALUES ('${ACC}', 'x')`)).rejects.toThrow(/permission/i)
    await expect(as(A, `DELETE FROM leaderboard_targets`)).rejects.toThrow(/permission/i)
  })
  it('one target for everyone per metric and period; values are checked', async () => {
    await expect(db.query(`INSERT INTO leaderboard_targets (account_id, metric, period, target) VALUES ($1, 'won', 'month', 12)`, [ACC])).rejects.toThrow(/duplicate|unique/i)
    await db.query(`INSERT INTO leaderboard_targets (account_id, metric, period, user_id, target) VALUES ($1, 'won', 'month', $2, 12)`, [ACC, A])
    await expect(db.query(`INSERT INTO leaderboard_targets (account_id, metric, period, target) VALUES ($1, 'win_rate', 'month', 1)`, [ACC])).rejects.toThrow(/check/i)
    await expect(db.query(`INSERT INTO leaderboard_targets (account_id, metric, period, target) VALUES ($1, 'calls', 'day', 0)`, [ACC])).rejects.toThrow(/check/i)
    await expect(db.query(`INSERT INTO leaderboard_incentives (account_id, title) VALUES ($1, '  ')`, [ACC])).rejects.toThrow(/check/i)
  })
})
