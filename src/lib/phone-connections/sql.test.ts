// @vitest-environment node
/** Migration 098 on PGlite: one connection per person, one person per phone user id, the new permission. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { beforeAll, describe, expect, it } from 'vitest'

const MIGRATION = readFileSync(join(process.cwd(), 'supabase/migrations/098_phone_connections.sql'), 'utf8')
const STUB = `
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE SCHEMA auth; CREATE TABLE auth.users (id UUID PRIMARY KEY DEFAULT gen_random_uuid());
CREATE TABLE accounts (id UUID PRIMARY KEY DEFAULT gen_random_uuid());
CREATE TYPE account_role_enum AS ENUM ('owner','admin','agent','viewer');
CREATE TABLE account_roles (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), account_id UUID, name TEXT, description TEXT, base_role account_role_enum, permissions TEXT[] NOT NULL DEFAULT '{}', system_key TEXT, position INT, UNIQUE (account_id, system_key));
CREATE TABLE account_calling (account_id UUID PRIMARY KEY);
CREATE TABLE calls (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), account_id UUID);
`
let db: PGlite
let acc: string
let a: string
let b: string

beforeAll(async () => {
  db = new PGlite()
  await db.exec(STUB)
  acc = (await db.query<{ id: string }>(`INSERT INTO accounts DEFAULT VALUES RETURNING id`)).rows[0].id
  await db.query(`INSERT INTO account_roles (account_id, name, base_role, permissions, system_key) VALUES ($1, 'Team lead', 'agent', ARRAY['calls.qa'], 'team_lead'), ($1, 'Agent', 'agent', ARRAY['leaderboard.view'], 'agent')`, [acc])
  await db.exec(MIGRATION)
  a = (await db.query<{ id: string }>(`INSERT INTO auth.users DEFAULT VALUES RETURNING id`)).rows[0].id
  b = (await db.query<{ id: string }>(`INSERT INTO auth.users DEFAULT VALUES RETURNING id`)).rows[0].id
})

describe('migration 098', () => {
  it('team leads get phone.manage_others; agents do not', async () => {
    const rows = (await db.query<{ system_key: string; p: string[] }>(`SELECT system_key, permissions p FROM account_roles ORDER BY system_key`)).rows
    expect(rows.find((r) => r.system_key === 'team_lead')!.p).toContain('phone.manage_others')
    expect(rows.find((r) => r.system_key === 'agent')!.p).not.toContain('phone.manage_others')
  })
  it('running the permission update again does not add it twice', async () => {
    await db.exec(`UPDATE account_roles SET permissions = array_append(permissions, 'phone.manage_others') WHERE system_key IN ('admin','team_lead') AND NOT ('phone.manage_others' = ANY (permissions))`)
    const p = (await db.query<{ p: string[] }>(`SELECT permissions p FROM account_roles WHERE system_key = 'team_lead'`)).rows[0].p
    expect(p.filter((x) => x === 'phone.manage_others')).toHaveLength(1)
  })
  it('one connection per person, and one person per phone user id', async () => {
    await db.query(`INSERT INTO phone_connections (account_id, user_id, external_user_id) VALUES ($1, $2, 'Ext201')`, [acc, a])
    await expect(db.query(`INSERT INTO phone_connections (account_id, user_id) VALUES ($1, $2)`, [acc, a])).rejects.toThrow(/unique|duplicate/i)
    await expect(db.query(`INSERT INTO phone_connections (account_id, user_id, external_user_id) VALUES ($1, $2, 'ext201')`, [acc, b])).rejects.toThrow(/unique|duplicate/i)
  })
  it('people set up their own by default; recordings must be https', async () => {
    await db.query(`INSERT INTO account_calling (account_id) VALUES ($1)`, [acc])
    expect((await db.query<{ s: boolean }>(`SELECT self_setup s FROM account_calling`)).rows[0].s).toBe(true)
    await expect(db.query(`INSERT INTO calls (account_id, recording_url) VALUES ($1, 'http://x/y')`, [acc])).rejects.toThrow(/check/i)
    await db.query(`INSERT INTO calls (account_id, external_call_id, recording_url) VALUES ($1, 'c1', 'https://x/y')`, [acc])
    await expect(db.query(`INSERT INTO calls (account_id, external_call_id) VALUES ($1, 'c1')`, [acc])).rejects.toThrow(/unique|duplicate/i)
  })
})
