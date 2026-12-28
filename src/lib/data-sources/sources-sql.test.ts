// @vitest-environment node
/** Migration 095 on PGlite: tables, rules on fields, and duplicate events skipped. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { beforeAll, describe, expect, it } from 'vitest'

const MIGRATION = readFileSync(join(process.cwd(), 'supabase/migrations/095_data_sources.sql'), 'utf8')
const STUB = `
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE TABLE accounts (id UUID PRIMARY KEY DEFAULT gen_random_uuid());
CREATE TABLE leads (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), account_id UUID REFERENCES accounts(id));
CREATE FUNCTION is_account_member(UUID) RETURNS BOOLEAN LANGUAGE sql AS 'SELECT true';
`
let db: PGlite
let acc: string
let lead: string
let src: string

beforeAll(async () => {
  db = new PGlite()
  await db.exec(STUB)
  await db.exec(MIGRATION)
  acc = (await db.query<{ id: string }>(`INSERT INTO accounts DEFAULT VALUES RETURNING id`)).rows[0].id
  lead = (await db.query<{ id: string }>(`INSERT INTO leads (account_id) VALUES ($1) RETURNING id`, [acc])).rows[0].id
  src = (await db.query<{ id: string }>(`INSERT INTO data_sources (account_id, kind) VALUES ($1, 'mixpanel') RETURNING id`, [acc])).rows[0].id
})

describe('migration 095', () => {
  it('one connection of each kind per workspace', async () => {
    await expect(db.query(`INSERT INTO data_sources (account_id, kind) VALUES ($1, 'mixpanel')`, [acc])).rejects.toThrow(/unique|duplicate/i)
    await db.query(`INSERT INTO data_sources (account_id, kind) VALUES ($1, 'webhook')`, [acc])
  })

  it('fields need an event name, and a property where they read one', async () => {
    await db.query(`INSERT INTO activity_fields (account_id, label, kind, event_name) VALUES ($1, 'Installed', 'happened', 'Install')`, [acc])
    await db.query(`INSERT INTO activity_fields (account_id, label, kind, property) VALUES ($1, 'Plan', 'profile_property', 'plan')`, [acc])
    await expect(db.query(`INSERT INTO activity_fields (account_id, label, kind) VALUES ($1, 'X', 'count')`, [acc])).rejects.toThrow(/check/i)
    await expect(db.query(`INSERT INTO activity_fields (account_id, label, kind, event_name) VALUES ($1, 'X', 'event_property', 'E')`, [acc])).rejects.toThrow(/check/i)
  })

  it('the same event is stored once', async () => {
    const ins = `INSERT INTO activity_events (account_id, source_id, lead_id, external_id, name, occurred_at) VALUES ($1, $2, $3, 'i1', 'Install', now()) ON CONFLICT (source_id, external_id) DO NOTHING`
    await db.query(ins, [acc, src, lead])
    await db.query(ins, [acc, src, lead])
    expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM activity_events`)).rows[0].n).toBe(1)
  })

  it('deleting the connection removes its matches and events', async () => {
    await db.query(`INSERT INTO lead_source_ids (lead_id, source_id, account_id, external_id) VALUES ($1, $2, $3, 'u1')`, [lead, src, acc])
    await db.query(`DELETE FROM data_sources WHERE id = $1`, [src])
    expect((await db.query<{ n: number }>(`SELECT (SELECT count(*) FROM lead_source_ids) + (SELECT count(*) FROM activity_events) AS n`)).rows[0].n).toBe(0)
  })
})
