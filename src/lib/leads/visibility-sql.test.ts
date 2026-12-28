// @vitest-environment node
/** Migration 096 on PGlite: who can read which leads, lead history and calls. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { beforeAll, describe, expect, it } from 'vitest'

const MIGRATION = readFileSync(join(process.cwd(), 'supabase/migrations/096_lead_visibility.sql'), 'utf8')
const A = '00000000-0000-0000-0000-0000000000a1' // agent
const B = '00000000-0000-0000-0000-0000000000b2' // another agent
const L = '00000000-0000-0000-0000-0000000000c3' // team lead (leads.view_all)
const ACC = '00000000-0000-0000-0000-00000000acc0'
const STUB = `
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS UUID LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth TO authenticated; GRANT EXECUTE ON FUNCTION auth.uid() TO authenticated;
CREATE TABLE perms (user_id UUID, perm TEXT);
CREATE FUNCTION is_account_member(UUID) RETURNS BOOLEAN LANGUAGE sql STABLE AS $$ SELECT auth.uid() IS NOT NULL $$;
CREATE FUNCTION has_permission(UUID, TEXT) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT EXISTS (SELECT 1 FROM perms WHERE user_id = auth.uid() AND perm = $2) $$;
CREATE TABLE leads (id UUID PRIMARY KEY, account_id UUID, owner_id UUID);
CREATE TABLE lead_events (id SERIAL PRIMARY KEY, account_id UUID, lead_id UUID);
CREATE TABLE activity_events (id SERIAL PRIMARY KEY, account_id UUID, lead_id UUID);
CREATE TABLE lead_activity (id SERIAL PRIMARY KEY, account_id UUID, lead_id UUID);
CREATE TABLE calls (id SERIAL PRIMARY KEY, account_id UUID, user_id UUID, lead_id UUID);
ALTER TABLE leads ENABLE ROW LEVEL SECURITY; ALTER TABLE lead_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE activity_events ENABLE ROW LEVEL SECURITY; ALTER TABLE lead_activity ENABLE ROW LEVEL SECURITY;
ALTER TABLE calls ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON leads, lead_events, activity_events, lead_activity, calls TO authenticated;
`
let db: PGlite
const lead = (n: number) => `00000000-0000-0000-0000-00000000000${n}`

async function as<T>(uid: string, sql: string): Promise<T[]> {
  await db.exec(`SET test.uid = '${uid}'; SET ROLE authenticated;`)
  try {
    return (await db.query<T>(sql)).rows
  } finally {
    await db.exec(`RESET ROLE;`)
  }
}
const ids = async (uid: string, table: string) => (await as<{ id: string }>(uid, `SELECT id::text FROM ${table} ORDER BY id`)).map((r) => r.id)

beforeAll(async () => {
  db = new PGlite()
  await db.exec(STUB)
  await db.exec(MIGRATION)
  await db.exec(`
    INSERT INTO perms VALUES ('${L}', 'leads.view_all');
    INSERT INTO leads VALUES ('${lead(1)}', '${ACC}', '${A}'), ('${lead(2)}', '${ACC}', '${B}'), ('${lead(3)}', '${ACC}', NULL);
    INSERT INTO lead_events (account_id, lead_id) VALUES ('${ACC}', '${lead(1)}'), ('${ACC}', '${lead(2)}');
    INSERT INTO activity_events (account_id, lead_id) VALUES ('${ACC}', '${lead(1)}'), ('${ACC}', '${lead(2)}');
    INSERT INTO lead_activity (account_id, lead_id) VALUES ('${ACC}', '${lead(2)}');
    -- 1: A on own lead; 2: B on B's lead; 3: A's call, no lead; 4: B calling A's lead
    INSERT INTO calls (account_id, user_id, lead_id) VALUES ('${ACC}', '${A}', '${lead(1)}'), ('${ACC}', '${B}', '${lead(2)}'), ('${ACC}', '${A}', NULL), ('${ACC}', '${B}', '${lead(1)}');
  `)
})

describe('migration 096', () => {
  it('an agent reads only leads assigned to them; no pool', async () => {
    expect(await ids(A, 'leads')).toEqual([lead(1)])
    expect(await ids(B, 'leads')).toEqual([lead(2)])
  })
  it('leads.view_all reads every lead, unassigned too', async () => {
    expect(await ids(L, 'leads')).toEqual([lead(1), lead(2), lead(3)])
  })
  it('lead history and app activity follow the lead', async () => {
    expect(await ids(A, 'lead_events')).toEqual(['1'])
    expect(await ids(A, 'activity_events')).toEqual(['1'])
    expect(await ids(A, 'lead_activity')).toEqual([])
    expect(await ids(L, 'lead_activity')).toEqual(['1'])
  })
  it('calls: my own, plus every call on a lead I can see', async () => {
    expect(await ids(A, 'calls')).toEqual(['1', '3', '4'])
    expect(await ids(B, 'calls')).toEqual(['2', '4'])
  })
  it('calls.view_all reads every call', async () => {
    await db.exec(`INSERT INTO perms VALUES ('${B}', 'calls.view_all')`)
    expect(await ids(B, 'calls')).toEqual(['1', '2', '3', '4'])
  })
  it('signed out reads nothing', async () => {
    expect(await ids('', 'leads')).toEqual([])
  })
})
