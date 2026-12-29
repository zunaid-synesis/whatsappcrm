// @vitest-environment node
/** Migration 106 on PGlite: app users need "View app users"; members never write; leads get the App source. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { beforeAll, describe, expect, it } from 'vitest'

const A = '00000000-0000-0000-0000-0000000000a1'
const B = '00000000-0000-0000-0000-0000000000b2'
const ACC = '00000000-0000-0000-0000-00000000acc0'
const STUB = `
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE ROLE postgres_owner;
CREATE SCHEMA auth; CREATE TABLE auth.users (id UUID PRIMARY KEY);
CREATE FUNCTION auth.uid() RETURNS UUID LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth TO authenticated; GRANT EXECUTE ON FUNCTION auth.uid() TO authenticated;
CREATE TABLE perms (user_id UUID, perm TEXT);
CREATE FUNCTION has_permission(UUID, TEXT) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT EXISTS (SELECT 1 FROM perms WHERE user_id = auth.uid() AND perm = $2) $$;
CREATE TABLE accounts (id UUID PRIMARY KEY);
CREATE TABLE data_sources (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), account_id UUID, kind TEXT NOT NULL CONSTRAINT data_sources_kind_check CHECK (kind IN ('mixpanel', 'webhook')));
CREATE TABLE leads (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), source TEXT NOT NULL DEFAULT 'manual' CONSTRAINT leads_source_check CHECK (source IN ('manual')));
CREATE TABLE call_scripts (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), source TEXT CONSTRAINT call_scripts_source_check CHECK (source IN ('manual')));
CREATE TABLE account_roles (account_id UUID, name TEXT, description TEXT, base_role TEXT, permissions TEXT[], system_key TEXT, position INT);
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
  await db.exec(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'postgres') THEN CREATE ROLE postgres; END IF; END $$;`)
  await db.query(`INSERT INTO auth.users VALUES ($1), ($2)`, [A, B])
  await db.query(`INSERT INTO accounts VALUES ($1)`, [ACC])
  await db.query(`INSERT INTO perms VALUES ($1, 'app_users.view')`, [A])
  await db.query(`INSERT INTO account_roles (account_id, permissions, system_key) VALUES ($1, ARRAY['leads.view_all'], 'team_lead'), ($1, ARRAY['leaderboard.view'], 'agent')`, [ACC])
  await db.exec(readFileSync(join(process.cwd(), 'supabase/migrations/106_app_users.sql'), 'utf8'))
  const { rows } = await db.query<{ id: string }>(`INSERT INTO app_users (account_id, source, external_id, email) VALUES ($1, 'mixpanel', 'u1', 'a@x.com') RETURNING id`, [ACC])
  await db.query(`INSERT INTO app_user_events (account_id, app_user_id, external_id, name, occurred_at, duration_seconds) VALUES ($1, $2, 'e1', 'Meeting ended', now(), 60)`, [ACC, rows[0].id])
})

describe('migration 107', () => {
  it('adds the matching settings and how each link was made', async () => {
    const { rows: u } = await db.query<{ id: string }>(`INSERT INTO app_users (account_id, source, external_id) VALUES ($1, 'mixpanel', 'm107') RETURNING id`, [ACC])
    await db.exec(readFileSync(join(process.cwd(), 'supabase/migrations/107_app_user_matching.sql'), 'utf8'))
    await db.query(`UPDATE accounts SET app_user_match = '{"name": false}' WHERE id = $1`, [ACC])
    await db.query(`UPDATE app_users SET link_method = 'rule:plan' WHERE id = $1`, [u[0].id])
    await expect(db.query(`UPDATE app_users SET link_method = repeat('x', 200) WHERE id = $1`, [u[0].id])).rejects.toThrow(/check/i)
    await db.query(`DELETE FROM app_users WHERE id = $1`, [u[0].id])
  })
})

describe('migration 106', () => {
  it('only people with "View app users" see app users and events', async () => {
    expect(await as(A, `SELECT 1 FROM app_users`)).toHaveLength(1)
    expect(await as(A, `SELECT 1 FROM app_user_events`)).toHaveLength(1)
    expect(await as(B, `SELECT 1 FROM app_users`)).toHaveLength(0)
    expect(await as(B, `SELECT 1 FROM app_user_events`)).toHaveLength(0)
  })
  it('members cannot write; one row per source id; recordings must be https', async () => {
    await expect(as(A, `UPDATE app_users SET name = 'x'`)).rejects.toThrow(/permission/i)
    await expect(db.query(`INSERT INTO app_users (account_id, source, external_id) VALUES ($1, 'mixpanel', 'u1')`, [ACC])).rejects.toThrow(/duplicate|unique/i)
    await db.query(`INSERT INTO app_users (account_id, source, external_id) VALUES ($1, 'database', 'u1')`, [ACC])
    const { rows } = await db.query<{ id: string }>(`SELECT id FROM app_users WHERE source = 'mixpanel'`)
    await expect(db.query(`INSERT INTO app_user_events (account_id, app_user_id, external_id, name, occurred_at, recording_url) VALUES ($1, $2, 'e2', 'x', now(), 'http://x')`, [ACC, rows[0].id])).rejects.toThrow(/check/i)
    await expect(db.query(`INSERT INTO app_users (account_id, source, external_id) VALUES ($1, 'other', 'u2')`, [ACC])).rejects.toThrow(/check/i)
  })
  it('adds the database connection kind, the App lead source and the permission for team leads', async () => {
    await db.query(`INSERT INTO data_sources (account_id, kind) VALUES ($1, 'database')`, [ACC])
    await db.query(`INSERT INTO leads (source) VALUES ('app')`)
    await db.query(`INSERT INTO call_scripts (source) VALUES ('app')`)
    const roles = (await db.query<{ system_key: string; permissions: string[] }>(`SELECT system_key, permissions FROM account_roles ORDER BY system_key`)).rows
    expect(roles.find((r) => r.system_key === 'team_lead')!.permissions).toContain('app_users.view')
    expect(roles.find((r) => r.system_key === 'agent')!.permissions).not.toContain('app_users.view')
  })
})
