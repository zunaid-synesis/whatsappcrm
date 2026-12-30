// @vitest-environment node
/**
 * Runs migration 094 on an in-memory Postgres (PGlite) with a small copy
 * of the tables it touches. Checks the ready roles, that account_role and
 * the role row stay in step, the member role RPC and has_permission.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { beforeEach, describe, expect, it } from 'vitest'

const MIGRATION = readFileSync(join(process.cwd(), 'supabase/migrations/094_roles.sql'), 'utf8')

const STUB = `
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS UUID LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid', true), '')::uuid $$;
CREATE TYPE account_role_enum AS ENUM ('owner', 'admin', 'agent', 'viewer');
CREATE TABLE accounts (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), name TEXT);
CREATE FUNCTION is_account_member(UUID) RETURNS BOOLEAN LANGUAGE sql AS 'SELECT true';
CREATE TABLE profiles (user_id UUID PRIMARY KEY, full_name TEXT, account_id UUID REFERENCES accounts(id), account_role account_role_enum);
CREATE TABLE account_invitations (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), account_id UUID REFERENCES accounts(id), role account_role_enum, accepted_at TIMESTAMPTZ);
`

const OWNER = '00000000-0000-0000-0000-000000000001'
const ADMIN = '00000000-0000-0000-0000-000000000002'
const AGENT = '00000000-0000-0000-0000-000000000003'
const OTHER = '00000000-0000-0000-0000-000000000009'

let db: PGlite
let acc: string

async function one<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T> {
  return (await db.query<T>(sql, params)).rows[0]
}
const as = (uid: string) => db.query(`SELECT set_config('test.uid', $1, false)`, [uid])
const roleId = async (key: string, account = acc) =>
  (await one<{ id: string }>(`SELECT id FROM account_roles WHERE account_id = $1 AND system_key = $2`, [account, key])).id
const profile = (uid: string) => one<{ account_role: string; custom_role_id: string | null }>(`SELECT account_role, custom_role_id FROM profiles WHERE user_id = $1`, [uid])

beforeEach(async () => {
  db = new PGlite()
  await db.exec(STUB)
  acc = (await one<{ id: string }>(`INSERT INTO accounts (name) VALUES ('A') RETURNING id`)).id
  await db.query(`INSERT INTO profiles VALUES ($1, 'O', $4, 'owner'), ($2, 'Ad', $4, 'admin'), ($3, 'Ag', $4, 'agent')`, [OWNER, ADMIN, AGENT, acc])
  await db.exec(MIGRATION)
})

describe('migration 094', () => {
  it('seeds the four ready roles for existing and new accounts', async () => {
    const r = await db.query<{ system_key: string; base_role: string }>(`SELECT system_key, base_role FROM account_roles WHERE account_id = $1 ORDER BY position`, [acc])
    expect(r.rows).toEqual([
      { system_key: 'admin', base_role: 'admin' },
      { system_key: 'team_lead', base_role: 'agent' },
      { system_key: 'agent', base_role: 'agent' },
      { system_key: 'viewer', base_role: 'viewer' },
    ])
    const b = (await one<{ id: string }>(`INSERT INTO accounts (name) VALUES ('B') RETURNING id`)).id
    expect((await one<{ n: number }>(`SELECT count(*)::int AS n FROM account_roles WHERE account_id = $1`, [b])).n).toBe(4)
  })

  it('backfills members to the ready role for their level; the owner has none', async () => {
    expect((await profile(OWNER)).custom_role_id).toBeNull()
    expect((await profile(ADMIN)).custom_role_id).toBe(await roleId('admin'))
    expect((await profile(AGENT)).custom_role_id).toBe(await roleId('agent'))
  })

  it('keeps the role in step when older RPCs change account_role', async () => {
    await db.query(`UPDATE profiles SET account_role = 'viewer' WHERE user_id = $1`, [AGENT])
    expect((await profile(AGENT)).custom_role_id).toBe(await roleId('viewer'))
    // A role from another account or level falls back to the ready role.
    const b = (await one<{ id: string }>(`INSERT INTO accounts (name) VALUES ('B') RETURNING id`)).id
    await db.query(`UPDATE profiles SET custom_role_id = $2 WHERE user_id = $1`, [AGENT, await roleId('viewer', b)])
    expect((await profile(AGENT)).custom_role_id).toBe(await roleId('viewer'))
  })

  it('set_member_custom_role gives a member a role and its access level', async () => {
    await as(ADMIN)
    await db.query(`SELECT set_member_custom_role($1, $2)`, [AGENT, await roleId('team_lead')])
    expect(await profile(AGENT)).toEqual({ account_role: 'agent', custom_role_id: await roleId('team_lead') })
    await db.query(`SELECT set_member_custom_role($1, $2)`, [AGENT, await roleId('admin')])
    expect((await profile(AGENT)).account_role).toBe('admin')
  })

  it('set_member_custom_role refuses agents, the owner, yourself and other accounts’ roles', async () => {
    const tl = await roleId('team_lead')
    await as(AGENT)
    await expect(db.query(`SELECT set_member_custom_role($1, $2)`, [ADMIN, tl])).rejects.toThrow(/admin role/)
    await as(ADMIN)
    await expect(db.query(`SELECT set_member_custom_role($1, $2)`, [OWNER, tl])).rejects.toThrow(/owner/)
    await expect(db.query(`SELECT set_member_custom_role($1, $2)`, [ADMIN, tl])).rejects.toThrow(/own role/)
    const b = (await one<{ id: string }>(`INSERT INTO accounts (name) VALUES ('B') RETURNING id`)).id
    await expect(db.query(`SELECT set_member_custom_role($1, $2)`, [AGENT, await roleId('team_lead', b)])).rejects.toThrow(/Role not found/)
    await db.query(`INSERT INTO profiles VALUES ($1, 'X', $2, 'agent')`, [OTHER, b])
    await expect(db.query(`SELECT set_member_custom_role($1, $2)`, [OTHER, tl])).rejects.toThrow(/not a member/)
  })

  it('has_permission follows the role; owners and admins have everything', async () => {
    const has = async (uid: string, p: string) => {
      await as(uid)
      return (await one<{ ok: boolean }>(`SELECT has_permission($1, $2) AS ok`, [acc, p])).ok
    }
    expect(await has(OWNER, 'calls.qa')).toBe(true)
    expect(await has(ADMIN, 'leads.assign')).toBe(true)
    expect(await has(AGENT, 'leads.view_all')).toBe(false)
    expect(await has(AGENT, 'leaderboard.view')).toBe(true)
    await as(ADMIN)
    await db.query(`SELECT set_member_custom_role($1, $2)`, [AGENT, await roleId('team_lead')])
    expect(await has(AGENT, 'leads.view_all')).toBe(true)
    expect(await has(OTHER, 'leads.view_all')).toBe(false)
  })

  it('members cannot change their own role column', async () => {
    // Migration 055 created this trigger; 094 replaces its function.
    await db.exec(`CREATE TRIGGER enforce_profile_privilege_columns BEFORE INSERT OR UPDATE ON profiles FOR EACH ROW EXECUTE FUNCTION enforce_profile_privilege_columns()`)
    await db.exec(`GRANT ALL ON profiles TO authenticated`)
    await db.exec(`SET ROLE authenticated`)
    await expect(db.query(`UPDATE profiles SET custom_role_id = NULL WHERE user_id = $1`, [AGENT])).rejects.toThrow(/cannot be changed directly/)
    await db.query(`UPDATE profiles SET full_name = 'New' WHERE user_id = $1`, [AGENT])
    await db.exec(`RESET ROLE`)
    expect((await one<{ full_name: string }>(`SELECT full_name FROM profiles WHERE user_id = $1`, [AGENT])).full_name).toBe('New')
  })
})

describe('migration 111 (page permissions)', () => {
  const M111 = readFileSync(join(process.cwd(), 'supabase/migrations/111_page_permissions.sql'), 'utf8')

  it('gives every existing role every page, keeps its other permissions, and seeds new accounts with pages', async () => {
    await db.query(`INSERT INTO account_roles (account_id, name, base_role, permissions) VALUES ($1, 'Custom', 'agent', ARRAY['calls.qa'])`, [acc])
    await db.exec(M111)
    const rows = (await db.query<{ name: string; permissions: string[] }>(`SELECT name, permissions FROM account_roles WHERE account_id = $1`, [acc])).rows
    for (const r of rows) {
      expect(r.permissions).toEqual(expect.arrayContaining(['page.dashboard', 'page.inbox', 'page.agents']))
      expect(new Set(r.permissions).size).toBe(r.permissions.length)
    }
    expect(rows.find((r) => r.name === 'Custom')!.permissions).toContain('calls.qa')
    const b = (await one<{ id: string }>(`INSERT INTO accounts (name) VALUES ('B') RETURNING id`)).id
    const agent = await one<{ permissions: string[] }>(`SELECT permissions FROM account_roles WHERE account_id = $1 AND system_key = 'agent'`, [b])
    expect(agent.permissions).toEqual(expect.arrayContaining(['page.leads', 'leaderboard.view']))
  })
})

describe('migration 112 (accounts created page)', () => {
  it('gives the page to roles that can view App users, and to new Admin and Team lead roles', async () => {
    await db.exec(readFileSync(join(process.cwd(), 'supabase/migrations/111_page_permissions.sql'), 'utf8'))
    await db.query(`UPDATE account_roles SET permissions = array_append(permissions, 'app_users.view') WHERE account_id = $1 AND system_key = 'team_lead'`, [acc])
    await db.exec(readFileSync(join(process.cwd(), 'supabase/migrations/112_accounts_created_page.sql'), 'utf8'))
    const has = async (key: string, account = acc) =>
      (await one<{ ok: boolean }>(`SELECT 'page.accounts_created' = ANY(permissions) AS ok FROM account_roles WHERE account_id = $1 AND system_key = $2`, [account, key])).ok
    expect(await has('admin')).toBe(true)
    expect(await has('team_lead')).toBe(true)
    expect(await has('agent')).toBe(false)
    const b = (await one<{ id: string }>(`INSERT INTO accounts (name) VALUES ('B') RETURNING id`)).id
    expect(await has('team_lead', b)).toBe(true)
    expect(await has('viewer', b)).toBe(false)
  })
})
