// @vitest-environment node
/** Migration 097 on PGlite: reasons, the setting, and history that outlives a deleted reason. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { beforeAll, describe, expect, it } from 'vitest'

const MIGRATION = readFileSync(join(process.cwd(), 'supabase/migrations/097_stage_reasons.sql'), 'utf8')
const STUB = `
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE TABLE accounts (id UUID PRIMARY KEY DEFAULT gen_random_uuid());
CREATE TABLE lead_stages (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), account_id UUID REFERENCES accounts(id) ON DELETE CASCADE);
CREATE TABLE lead_events (id SERIAL PRIMARY KEY, account_id UUID, kind TEXT);
CREATE FUNCTION is_account_member(UUID) RETURNS BOOLEAN LANGUAGE sql AS 'SELECT true';
`
let db: PGlite
let acc: string
let stage: string

beforeAll(async () => {
  db = new PGlite()
  await db.exec(STUB)
  await db.exec(MIGRATION)
  acc = (await db.query<{ id: string }>(`INSERT INTO accounts DEFAULT VALUES RETURNING id`)).rows[0].id
  stage = (await db.query<{ id: string }>(`INSERT INTO lead_stages (account_id) VALUES ($1) RETURNING id`, [acc])).rows[0].id
})

describe('migration 097', () => {
  it('reason required is off by default', async () => {
    expect((await db.query<{ r: boolean }>(`SELECT stage_reason_required r FROM accounts WHERE id = $1`, [acc])).rows[0].r).toBe(false)
  })
  it('reasons need a label; a blank one is refused', async () => {
    await db.query(`INSERT INTO lead_stage_reasons (account_id, label) VALUES ($1, 'Other')`, [acc])
    await expect(db.query(`INSERT INTO lead_stage_reasons (account_id, label) VALUES ($1, '   ')`, [acc])).rejects.toThrow(/check/i)
  })
  it('deleting a reason keeps the history label', async () => {
    const id = (await db.query<{ id: string }>(`INSERT INTO lead_stage_reasons (account_id, stage_id, label) VALUES ($1, $2, 'Price') RETURNING id`, [acc, stage])).rows[0].id
    await db.query(`INSERT INTO lead_events (account_id, kind, reason_id, reason, reason_note) VALUES ($1, 'stage', $2, 'Price', 'too high')`, [acc, id])
    await db.query(`DELETE FROM lead_stage_reasons WHERE id = $1`, [id])
    const row = (await db.query<{ reason_id: string | null; reason: string }>(`SELECT reason_id, reason FROM lead_events`)).rows[0]
    expect(row).toEqual({ reason_id: null, reason: 'Price' })
  })
  it("deleting a stage removes that stage's reasons", async () => {
    await db.query(`INSERT INTO lead_stage_reasons (account_id, stage_id, label) VALUES ($1, $2, 'Gone')`, [acc, stage])
    await db.query(`DELETE FROM lead_stages WHERE id = $1`, [stage])
    expect((await db.query<{ n: number }>(`SELECT count(*)::int n FROM lead_stage_reasons WHERE label = 'Gone'`)).rows[0].n).toBe(0)
  })
})
