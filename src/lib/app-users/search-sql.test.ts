// @vitest-environment node
/** Migration 109 on PGlite: one search text covers profile properties, event names and event properties. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm'
import { beforeAll, describe, expect, it } from 'vitest'

const ACC = '00000000-0000-0000-0000-00000000acc0'
const STUB = `
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE SCHEMA auth; CREATE TABLE auth.users (id UUID PRIMARY KEY);
CREATE FUNCTION auth.uid() RETURNS UUID LANGUAGE sql STABLE AS $$ SELECT NULL::uuid $$;
CREATE FUNCTION has_permission(UUID, TEXT) RETURNS BOOLEAN LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE TABLE accounts (id UUID PRIMARY KEY);
CREATE TABLE data_sources (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), account_id UUID, kind TEXT NOT NULL CONSTRAINT data_sources_kind_check CHECK (kind IN ('mixpanel', 'webhook')));
CREATE TABLE leads (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), source TEXT NOT NULL DEFAULT 'manual' CONSTRAINT leads_source_check CHECK (source IN ('manual')));
CREATE TABLE call_scripts (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), source TEXT CONSTRAINT call_scripts_source_check CHECK (source IN ('manual')));
CREATE TABLE account_roles (account_id UUID, name TEXT, description TEXT, base_role TEXT, permissions TEXT[], system_key TEXT, position INT);
CREATE SCHEMA extensions;
`
const mig = (n: string) => readFileSync(join(process.cwd(), 'supabase/migrations', n), 'utf8')
let db: PGlite
let user: string

beforeAll(async () => {
  db = new PGlite({ extensions: { pg_trgm } })
  await db.exec(STUB)
  await db.exec(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'postgres') THEN CREATE ROLE postgres; END IF; END $$;`)
  await db.query(`INSERT INTO accounts VALUES ($1)`, [ACC])
  await db.exec(mig('106_app_users.sql'))
  await db.exec(mig('107_app_user_matching.sql'))
  await db.exec(mig('109_app_user_search.sql'))
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO app_users (account_id, source, external_id, name, email, properties) VALUES ($1, 'mixpanel', 'u1', 'Morsaline', 'm@x.com', '{"Plan":"Pro","City":"Dhaka"}') RETURNING id`,
    [ACC],
  )
  user = rows[0].id
  await db.query(
    `INSERT INTO app_user_events (account_id, app_user_id, external_id, name, occurred_at, properties) VALUES ($1, $2, 'e1', 'Start meeting', now(), '{"Meeting Type":"Webinar","Room":"R-77"}')`,
    [ACC, user],
  )
})

const find = async (q: string) => (await db.query<{ id: string }>(`SELECT id FROM app_users WHERE search_text ILIKE $1`, [`%${q.toLowerCase()}%`])).rows.length

describe('migration 109', () => {
  it('searches name, email and every profile property', async () => {
    expect(await find('morsa')).toBe(1)
    expect(await find('Dhaka')).toBe(1)
    expect(await find('plan')).toBe(1)
    expect(await find('nowhere')).toBe(0)
  })

  it('finds people by event name, event property name and value after a refresh', async () => {
    expect(await find('webinar')).toBe(0)
    const { rows } = await db.query<{ n: number }>(`SELECT refresh_app_user_event_search(ARRAY[$1]::uuid[]) AS n`, [user])
    expect(rows[0].n).toBe(1)
    expect(await find('start meeting')).toBe(1)
    expect(await find('meeting type')).toBe(1)
    expect(await find('R-77')).toBe(1)
    // Nothing new: nothing written.
    expect((await db.query<{ n: number }>(`SELECT refresh_app_user_event_search(ARRAY[$1]::uuid[]) AS n`, [user])).rows[0].n).toBe(0)
  })

  it('clears the summary when events are gone', async () => {
    await db.query(`DELETE FROM app_user_events WHERE app_user_id = $1`, [user])
    await db.query(`SELECT refresh_app_user_event_search(ARRAY[$1]::uuid[])`, [user])
    expect(await find('webinar')).toBe(0)
  })

  it('members cannot run the refresh', async () => {
    const { rows } = await db.query<{ ok: boolean }>(`SELECT has_function_privilege('authenticated', 'refresh_app_user_event_search(uuid[])', 'EXECUTE') AS ok`)
    expect(rows[0].ok).toBe(false)
  })
})
