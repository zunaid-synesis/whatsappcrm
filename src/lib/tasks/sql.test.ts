// @vitest-environment node
/** Migration 099 on PGlite: types seeded, old follow-ups become tasks, who can read which tasks. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { beforeAll, describe, expect, it } from 'vitest'

const MIGRATION = readFileSync(join(process.cwd(), 'supabase/migrations/099_tasks.sql'), 'utf8')
const A = '00000000-0000-0000-0000-0000000000a1' // agent
const B = '00000000-0000-0000-0000-0000000000b2' // another agent
const L = '00000000-0000-0000-0000-0000000000c3' // team lead (tasks.view_team)
const ACC = '00000000-0000-0000-0000-00000000acc0'
const STUB = `
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE SCHEMA auth;
CREATE TABLE auth.users (id UUID PRIMARY KEY);
CREATE FUNCTION auth.uid() RETURNS UUID LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth TO authenticated; GRANT EXECUTE ON FUNCTION auth.uid() TO authenticated;
CREATE TABLE perms (user_id UUID, perm TEXT);
CREATE FUNCTION is_account_member(UUID) RETURNS BOOLEAN LANGUAGE sql STABLE AS $$ SELECT auth.uid() IS NOT NULL $$;
CREATE FUNCTION has_permission(UUID, TEXT) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT EXISTS (SELECT 1 FROM perms WHERE user_id = auth.uid() AND perm = $2) $$;
CREATE TABLE accounts (id UUID PRIMARY KEY DEFAULT gen_random_uuid());
CREATE TABLE contacts (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), account_id UUID);
CREATE TABLE leads (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), account_id UUID, owner_id UUID, contact_id UUID, follow_up_at TIMESTAMPTZ, follow_up_notified_at TIMESTAMPTZ);
CREATE TABLE notifications (id SERIAL PRIMARY KEY, type TEXT);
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
  await db.query(`INSERT INTO auth.users VALUES ($1), ($2), ($3)`, [A, B, L])
  await db.query(`INSERT INTO accounts (id) VALUES ($1)`, [ACC])
  await db.query(`INSERT INTO perms VALUES ($1, 'tasks.view_team')`, [L])
  await db.query(`INSERT INTO leads (account_id, owner_id, follow_up_at, follow_up_notified_at) VALUES ($1, $2, '2026-12-30T09:00:00Z', NULL), ($1, $2, NULL, NULL), ($1, $3, '2026-12-20T09:00:00Z', '2026-12-20T09:00:00Z')`, [ACC, A, B])
  await db.exec(MIGRATION)
})

describe('migration 099', () => {
  it('seeds the task types, with one follow-up type', async () => {
    const rows = (await db.query<{ name: string; system_key: string | null }>(`SELECT name, system_key FROM task_types ORDER BY position`)).rows
    expect(rows.map((r) => r.name)).toEqual(['Follow-up call', 'Schedule meeting', 'Demo booking', 'Send quote', 'Other'])
    expect(rows.filter((r) => r.system_key === 'follow_up')).toHaveLength(1)
  })
  it('a new workspace gets its types too', async () => {
    const id = (await db.query<{ id: string }>(`INSERT INTO accounts DEFAULT VALUES RETURNING id`)).rows[0].id
    expect((await db.query(`SELECT 1 FROM task_types WHERE account_id = $1`, [id])).rows).toHaveLength(5)
  })
  it('existing follow-up dates became follow-up tasks for the owner, keeping the reminder state', async () => {
    const rows = (await db.query<{ assignee_id: string; due_at: Date; notified_at: Date | null; source: string }>(`SELECT assignee_id, due_at, notified_at, source FROM tasks ORDER BY due_at`)).rows
    expect(rows).toHaveLength(2)
    expect(rows.every((r) => r.source === 'follow_up')).toBe(true)
    expect(rows[0]).toMatchObject({ assignee_id: B })
    expect(rows[0].notified_at).not.toBeNull()
    expect(rows[1]).toMatchObject({ assignee_id: A, notified_at: null })
  })
  it('running it again makes no second copy', async () => {
    await db.exec(MIGRATION)
    expect((await db.query(`SELECT 1 FROM tasks`)).rows).toHaveLength(2)
  })
  it('agents read their own tasks; team leads read all', async () => {
    await db.query(`INSERT INTO tasks (account_id, description, assignee_id, created_by) VALUES ($1, 'made by A for B', $3, $2)`, [ACC, A, B])
    expect(await as(A, `SELECT 1 FROM tasks`)).toHaveLength(2) // their follow-up + the one they made
    expect(await as(B, `SELECT 1 FROM tasks`)).toHaveLength(2)
    expect(await as(L, `SELECT 1 FROM tasks`)).toHaveLength(3)
  })
  it('signed-in users cannot write tasks directly', async () => {
    await expect(as(A, `INSERT INTO tasks (account_id, description) VALUES ('${ACC}', 'x')`)).rejects.toThrow(/permission/i)
  })
  it('allows the task notification types', async () => {
    await db.exec(`INSERT INTO notifications (type) VALUES ('task_due'), ('task_assigned')`)
    await expect(db.exec(`INSERT INTO notifications (type) VALUES ('task_whatever')`)).rejects.toThrow(/check/i)
  })
})
