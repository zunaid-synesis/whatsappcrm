// @vitest-environment node
/** Migration 101 on PGlite: QA reviews readable by QA people and the agent only. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { beforeAll, describe, expect, it } from 'vitest'

const MIGRATION = readFileSync(join(process.cwd(), 'supabase/migrations/101_call_activity_qa.sql'), 'utf8')
const A = '00000000-0000-0000-0000-0000000000a1'
const B = '00000000-0000-0000-0000-0000000000b2'
const Q = '00000000-0000-0000-0000-0000000000c3'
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
CREATE TABLE account_calling (account_id UUID PRIMARY KEY);
CREATE TABLE calls (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), account_id UUID, started_at TIMESTAMPTZ DEFAULT now());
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
  await db.query(`INSERT INTO auth.users VALUES ($1), ($2), ($3)`, [A, B, Q])
  await db.query(`INSERT INTO accounts VALUES ($1)`, [ACC])
  await db.query(`INSERT INTO perms VALUES ($1, 'calls.qa')`, [Q])
  await db.exec(MIGRATION)
})

describe('migration 101', () => {
  it('reviews: the agent sees their own, QA sees all, others nothing', async () => {
    const call = (await db.query<{ id: string }>(`INSERT INTO calls (account_id) VALUES ($1) RETURNING id`, [ACC])).rows[0].id
    await db.query(`INSERT INTO call_reviews (account_id, call_id, agent_id, reviewer_id, total, max_total) VALUES ($1, $2, $3, $4, 3, 5)`, [ACC, call, A, Q])
    expect(await as(A, `SELECT 1 FROM call_reviews`)).toHaveLength(1)
    expect(await as(Q, `SELECT 1 FROM call_reviews`)).toHaveLength(1)
    expect(await as(B, `SELECT 1 FROM call_reviews`)).toHaveLength(0)
  })
  it('one review per call; total within max', async () => {
    const call = (await db.query<{ id: string }>(`INSERT INTO calls (account_id) VALUES ($1) RETURNING id`, [ACC])).rows[0].id
    await db.query(`INSERT INTO call_reviews (account_id, call_id, total, max_total) VALUES ($1, $2, 1, 5)`, [ACC, call])
    await expect(db.query(`INSERT INTO call_reviews (account_id, call_id) VALUES ($1, $2)`, [ACC, call])).rejects.toThrow(/unique|duplicate/i)
    await expect(db.query(`UPDATE call_reviews SET total = 9 WHERE call_id = $1`, [call])).rejects.toThrow(/check/i)
  })
  it('recording paths must be under the account folder', async () => {
    await expect(db.query(`INSERT INTO calls (account_id, recording_path) VALUES ($1, '../../etc/passwd')`, [ACC])).rejects.toThrow(/check/i)
    await db.query(`INSERT INTO calls (account_id, recording_path) VALUES ($1, $2)`, [ACC, `account-${ACC}/00000000-0000-0000-0000-000000000001.mp3`])
  })
  it('criteria points 1–10; members cannot write directly', async () => {
    await expect(db.query(`INSERT INTO qa_criteria (account_id, label, max_points) VALUES ($1, 'x', 11)`, [ACC])).rejects.toThrow(/check/i)
    await expect(as(A, `INSERT INTO qa_criteria (account_id, label) VALUES ('${ACC}', 'x')`)).rejects.toThrow(/permission/i)
  })
})
