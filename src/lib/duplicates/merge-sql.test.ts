// @vitest-environment node
/**
 * Runs migration 093 on an in-memory Postgres (PGlite) with a small copy
 * of the tables it touches, then merges real rows. Checks the merge moves
 * every linked row, keeps WhatsApp and Messenger, refuses two different
 * ids of one kind, never drops a deal, and rolls back completely when
 * anything fails halfway.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { beforeEach, describe, expect, it } from 'vitest'

const MIGRATION = readFileSync(join(process.cwd(), 'supabase/migrations/093_duplicates.sql'), 'utf8')
const SECOND_PHONE = readFileSync(join(process.cwd(), 'supabase/migrations/110_merge_second_phone.sql'), 'utf8')

const STUB = `
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE SCHEMA auth;
CREATE TABLE auth.users (id UUID PRIMARY KEY);
CREATE TABLE accounts (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), name TEXT);
CREATE FUNCTION is_account_member(UUID) RETURNS BOOLEAN LANGUAGE sql AS 'SELECT true';
CREATE TABLE contacts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), account_id UUID NOT NULL REFERENCES accounts(id), user_id UUID,
  phone TEXT NOT NULL DEFAULT '', name TEXT, email TEXT, company TEXT, avatar_url TEXT,
  created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now(),
  phone_normalized TEXT GENERATED ALWAYS AS (regexp_replace(COALESCE(phone, ''), '\\D', '', 'g')) STORED,
  wa_user_id TEXT, wa_parent_user_id TEXT, wa_username TEXT, referral_source JSONB, referral_received_at TIMESTAMPTZ, messenger_psid TEXT);
CREATE UNIQUE INDEX idx_contacts_account_phone_normalized ON contacts (account_id, phone_normalized) WHERE phone_normalized <> '';
CREATE UNIQUE INDEX idx_contacts_account_wa_user_id ON contacts (account_id, wa_user_id) WHERE wa_user_id IS NOT NULL;
CREATE UNIQUE INDEX idx_contacts_account_messenger_psid ON contacts (account_id, messenger_psid) WHERE messenger_psid IS NOT NULL;
CREATE TABLE conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), account_id UUID NOT NULL, contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  channel TEXT NOT NULL DEFAULT 'whatsapp', status TEXT DEFAULT 'open', assigned_agent_id UUID, last_message_text TEXT, last_message_at TIMESTAMPTZ,
  unread_count INT DEFAULT 0, first_inbound_at TIMESTAMPTZ, last_inbound_at TIMESTAMPTZ, last_reply_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now());
CREATE UNIQUE INDEX idx_conversations_account_contact ON conversations (account_id, contact_id);
CREATE TABLE messages (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE, content_text TEXT);
CREATE TABLE message_reactions (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), message_id UUID, conversation_id UUID REFERENCES conversations(id) ON DELETE CASCADE);
CREATE TABLE ai_usage_log (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), conversation_id UUID REFERENCES conversations(id) ON DELETE SET NULL);
CREATE TABLE contact_tags (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), contact_id UUID REFERENCES contacts(id) ON DELETE CASCADE, tag_id UUID, created_at TIMESTAMPTZ DEFAULT now(), UNIQUE (contact_id, tag_id));
CREATE TABLE contact_custom_values (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), contact_id UUID REFERENCES contacts(id) ON DELETE CASCADE, custom_field_id UUID, value TEXT, UNIQUE (contact_id, custom_field_id));
CREATE TABLE leads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), account_id UUID NOT NULL, contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL,
  stage_id UUID, owner_id UUID, name TEXT, phone TEXT, email TEXT, company TEXT, source TEXT DEFAULT 'manual', source_detail TEXT, source_ref TEXT,
  answers JSONB DEFAULT '{}', value NUMERIC, currency TEXT, follow_up_at TIMESTAMPTZ, deal_id UUID, created_by UUID, claimed_at TIMESTAMPTZ,
  stage_changed_at TIMESTAMPTZ, last_activity_at TIMESTAMPTZ, created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now(), source_id UUID);
CREATE TABLE lead_events (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), lead_id UUID NOT NULL REFERENCES leads(id) ON DELETE CASCADE, account_id UUID NOT NULL,
  user_id UUID, kind TEXT NOT NULL CHECK (kind IN ('created','stage','owner','note','converted','repeat','edited','call')), from_value TEXT, to_value TEXT, body TEXT, created_at TIMESTAMPTZ DEFAULT now());
CREATE TABLE contact_notes (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), contact_id UUID REFERENCES contacts(id) ON DELETE CASCADE, lead_id UUID REFERENCES leads(id) ON DELETE SET NULL, body TEXT);
CREATE TABLE deals (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL, conversation_id UUID REFERENCES conversations(id), title TEXT);
CREATE TABLE calls (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL, conversation_id UUID REFERENCES conversations(id) ON DELETE SET NULL, lead_id UUID REFERENCES leads(id) ON DELETE SET NULL);
CREATE TABLE emails (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), contact_id UUID REFERENCES contacts(id) ON DELETE CASCADE, lead_id UUID REFERENCES leads(id) ON DELETE SET NULL);
CREATE TABLE notifications (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL, conversation_id UUID REFERENCES conversations(id) ON DELETE CASCADE, lead_id UUID REFERENCES leads(id) ON DELETE CASCADE);
CREATE TABLE flow_runs (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), account_id UUID, contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL, conversation_id UUID REFERENCES conversations(id) ON DELETE SET NULL, status TEXT);
CREATE UNIQUE INDEX idx_one_active_run_per_contact ON flow_runs (account_id, contact_id) WHERE status = 'active';
CREATE TABLE automation_pending_executions (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), automation_id UUID, contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL, parked_step_id TEXT, status TEXT);
CREATE UNIQUE INDEX uq_wait ON automation_pending_executions (automation_id, contact_id, parked_step_id) WHERE status = 'pending';
CREATE TABLE meetings (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL, conversation_id UUID REFERENCES conversations(id) ON DELETE SET NULL);
CREATE TABLE broadcast_recipients (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL);
CREATE TABLE automation_logs (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL);
`

let db: PGlite
let acc: string

async function one<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T> {
  const r = await db.query<T>(sql, params)
  return r.rows[0]
}
async function count(sql: string, params: unknown[] = []): Promise<number> {
  return Number((await one<{ n: number }>(`SELECT count(*)::int AS n FROM ${sql}`, params)).n)
}
async function contact(fields: Record<string, unknown>): Promise<string> {
  const keys = Object.keys(fields)
  const r = await one<{ id: string }>(
    `INSERT INTO contacts (account_id, ${keys.join(', ')}) VALUES ($1, ${keys.map((_, i) => `$${i + 2}`).join(', ')}) RETURNING id`,
    [acc, ...Object.values(fields)],
  )
  return r.id
}
async function conversation(contactId: string, channel = 'whatsapp', at = '2026-01-01'): Promise<string> {
  return (await one<{ id: string }>(`INSERT INTO conversations (account_id, contact_id, channel, last_message_at, last_message_text, unread_count) VALUES ($1, $2, $3, $4, $3, 1) RETURNING id`, [acc, contactId, channel, at])).id
}
async function mergeContacts(keep: string, remove: string, fields: Record<string, unknown> = {}) {
  return one<{ r: Record<string, unknown> }>(`SELECT merge_contacts($1, $2, $3, $4::jsonb, NULL, NULL) AS r`, [acc, keep, remove, JSON.stringify(fields)])
}
async function mergeLeads(keep: string, remove: string, fields: Record<string, unknown> = {}) {
  return one<{ r: Record<string, unknown> }>(`SELECT merge_leads($1, $2, $3, $4::jsonb, NULL, NULL) AS r`, [acc, keep, remove, JSON.stringify(fields)])
}

beforeEach(async () => {
  db = new PGlite()
  await db.exec(STUB)
  await db.exec(MIGRATION)
  await db.exec(SECOND_PHONE)
  acc = (await one<{ id: string }>(`INSERT INTO accounts (name) VALUES ('t') RETURNING id`)).id
})

describe('migration 093', () => {
  it('allows one conversation per contact per channel', async () => {
    const c = await contact({ phone: '+8801712345678' })
    await conversation(c, 'whatsapp')
    await conversation(c, 'messenger')
    await expect(conversation(c, 'whatsapp')).rejects.toThrow()
  })

  it('stores each suggestion pair once, smaller id first', async () => {
    const a = await contact({ phone: '1' })
    const b = await contact({ phone: '2' })
    const [x, y] = a < b ? [a, b] : [b, a]
    await db.query(`INSERT INTO duplicate_suggestions (account_id, kind, contact_a, contact_b, reason, strength) VALUES ($1, 'contact', $2, $3, 'phone', 'strong')`, [acc, x, y])
    await expect(db.query(`INSERT INTO duplicate_suggestions (account_id, kind, contact_a, contact_b, reason, strength) VALUES ($1, 'contact', $2, $3, 'phone', 'strong')`, [acc, x, y])).rejects.toThrow()
    await expect(db.query(`INSERT INTO duplicate_suggestions (account_id, kind, contact_a, contact_b, reason, strength) VALUES ($1, 'contact', $2, $3, 'phone', 'strong')`, [acc, y, x])).rejects.toThrow()
  })
})

describe('merge_contacts', () => {
  it('merges one number saved in two formats into one contact and one chat', async () => {
    const keep = await contact({ phone: '+8801712345678', name: 'Rahim', email: null })
    const remove = await contact({ phone: '01712345678', name: 'Rahim U', email: 'r@x.com', company: 'Acme' })
    const kc = await conversation(keep, 'whatsapp', '2026-01-01')
    const rc = await conversation(remove, 'whatsapp', '2026-02-01')
    await db.query(`INSERT INTO messages (conversation_id, content_text) VALUES ($1, 'old'), ($2, 'new')`, [kc, rc])
    const tag = '00000000-0000-0000-0000-000000000001'
    await db.query(`INSERT INTO contact_tags (contact_id, tag_id) VALUES ($1, $3), ($2, $3), ($2, '00000000-0000-0000-0000-000000000002')`, [keep, remove, tag])
    await db.query(`INSERT INTO contact_notes (contact_id, body) VALUES ($1, 'note')`, [remove])
    await db.query(`INSERT INTO leads (account_id, contact_id, name) VALUES ($1, $2, 'L')`, [acc, remove])
    await db.query(`INSERT INTO deals (contact_id, conversation_id, title) VALUES ($1, $2, 'D')`, [remove, rc])
    await db.query(`INSERT INTO calls (contact_id, conversation_id) VALUES ($1, $2)`, [remove, rc])
    await db.query(`INSERT INTO emails (contact_id) VALUES ($1)`, [remove])
    await db.query(`INSERT INTO meetings (contact_id, conversation_id) VALUES ($1, $2)`, [remove, rc])

    const { r } = await mergeContacts(keep, remove, { same_whatsapp: true, email: 'r@x.com', company: 'Acme' })
    expect(r.kept).toBe(keep)

    expect(await count(`contacts`)).toBe(1)
    const k = await one<Record<string, string>>(`SELECT * FROM contacts WHERE id = $1`, [keep])
    expect(k).toMatchObject({ phone: '+8801712345678', name: 'Rahim', email: 'r@x.com', company: 'Acme' })
    expect(await count(`conversations WHERE contact_id = $1`, [keep])).toBe(1)
    expect(await count(`messages WHERE conversation_id = $1`, [kc])).toBe(2)
    const conv = await one<{ last_message_text: string; unread_count: number }>(`SELECT * FROM conversations WHERE id = $1`, [kc])
    expect(conv).toMatchObject({ last_message_text: 'whatsapp', unread_count: 2 })
    expect(await count(`contact_tags WHERE contact_id = $1`, [keep])).toBe(2)
    for (const t of ['contact_notes', 'leads', 'deals', 'calls', 'emails', 'meetings']) {
      expect(await count(`${t} WHERE contact_id = $1`, [keep])).toBe(1)
    }
    expect(await count(`deals WHERE conversation_id = $1`, [kc])).toBe(1)
    const log = await one<{ removed_record: Record<string, unknown> }>(`SELECT * FROM merge_log`)
    expect(log.removed_record).toMatchObject({ id: remove, phone: '01712345678', email: 'r@x.com' })
    expect((log.removed_record.tags as string[]).length).toBe(2)
  })

  it('keeps WhatsApp and Messenger for one person as two threads', async () => {
    const keep = await contact({ phone: '+8801712345678', wa_user_id: 'BD.1' })
    const remove = await contact({ messenger_psid: 'PSID1', name: 'From Messenger' })
    await conversation(keep, 'whatsapp')
    const mc = await conversation(remove, 'messenger')
    await mergeContacts(keep, remove)
    const k = await one<Record<string, string>>(`SELECT * FROM contacts WHERE id = $1`, [keep])
    expect(k).toMatchObject({ wa_user_id: 'BD.1', messenger_psid: 'PSID1', phone: '+8801712345678' })
    expect((await db.query(`SELECT channel FROM conversations WHERE contact_id = $1 ORDER BY channel`, [keep])).rows).toEqual([{ channel: 'messenger' }, { channel: 'whatsapp' }])
    expect(await count(`conversations WHERE id = $1`, [mc])).toBe(1)
  })

  it('refuses two different WhatsApp numbers and changes nothing', async () => {
    const a = await contact({ phone: '+8801712345678' })
    const b = await contact({ phone: '+8801812345678' })
    await conversation(a)
    await conversation(b)
    await expect(mergeContacts(a, b)).rejects.toThrow(/merge_two_whatsapp/)
    expect(await count(`contacts`)).toBe(2)
    expect(await count(`merge_log`)).toBe(0)
  })

  it('refuses two different Messenger ids', async () => {
    const a = await contact({ messenger_psid: 'P1' })
    const b = await contact({ messenger_psid: 'P2' })
    await expect(mergeContacts(a, b)).rejects.toThrow(/merge_two_messenger/)
  })

  it('keeps a WhatsApp chat on its number and the chosen number as the second phone', async () => {
    const a = await contact({ phone: '+8801712345678' })
    const b = await contact({ phone: '+8801812345678' })
    await conversation(a)
    await mergeContacts(a, b, { phone: '+8801812345678', name: 'Typed Name' })
    const k = await one<Record<string, unknown>>(`SELECT phone, secondary_phone, name FROM contacts WHERE id = $1`, [a])
    expect(k).toEqual({ phone: '+8801712345678', secondary_phone: '+8801812345678', name: 'Typed Name' })
  })

  it('keeps the other number when the removed contact has the WhatsApp chat', async () => {
    const a = await contact({ phone: '+8801712345678' })
    const b = await contact({ phone: '+8801812345678' })
    await conversation(b)
    await mergeContacts(a, b, { phone: '+8801712345678' })
    expect(await one(`SELECT phone, secondary_phone FROM contacts WHERE id = $1`, [a])).toEqual({ phone: '+8801812345678', secondary_phone: '+8801712345678' })
  })

  it('rolls back everything when a step fails halfway', async () => {
    const keep = await contact({ phone: '+8801712345678' })
    const remove = await contact({ phone: '01912345678', email: 'x@y.com' })
    const rc = await conversation(remove, 'messenger')
    await db.query(`INSERT INTO contact_tags (contact_id, tag_id) VALUES ($1, gen_random_uuid())`, [remove])
    await db.query(`INSERT INTO leads (account_id, contact_id) VALUES ($1, $2)`, [acc, remove])
    // Fail at the very last step (deleting the removed contact).
    await db.exec(`CREATE FUNCTION boom() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'disk full'; END $$;
      CREATE TRIGGER boom BEFORE DELETE ON contacts FOR EACH ROW EXECUTE FUNCTION boom();`)
    await expect(mergeContacts(keep, remove)).rejects.toThrow(/disk full/)
    const r = await one<Record<string, string>>(`SELECT * FROM contacts WHERE id = $1`, [remove])
    expect(r).toMatchObject({ phone: '01912345678', email: 'x@y.com' })
    expect(await count(`conversations WHERE id = $1 AND contact_id = $2`, [rc, remove])).toBe(1)
    expect(await count(`contact_tags WHERE contact_id = $1`, [remove])).toBe(1)
    expect(await count(`leads WHERE contact_id = $1`, [remove])).toBe(1)
    expect(await count(`merge_log`)).toBe(0)
  })

  it('a second merge of the same pair is refused (already merged)', async () => {
    const a = await contact({ phone: '+8801712345678' })
    const b = await contact({ phone: '01712345678' })
    await mergeContacts(a, b)
    await expect(mergeContacts(a, b)).rejects.toThrow(/merge_not_found/)
    await expect(mergeContacts(b, a)).rejects.toThrow(/merge_not_found/)
    expect(await count(`contacts`)).toBe(1)
  })

  it('stops a clashing flow run, moves suggestions, and asks about two leads', async () => {
    const keep = await contact({ phone: '+8801712345678' })
    const remove = await contact({ phone: '01712345678' })
    const other = await contact({ phone: '+8801512345678' })
    await db.query(`INSERT INTO flow_runs (account_id, contact_id, status) VALUES ($1, $2, 'active'), ($1, $3, 'active')`, [acc, keep, remove])
    const [x, y] = remove < other ? [remove, other] : [other, remove]
    await db.query(`INSERT INTO duplicate_suggestions (account_id, kind, contact_a, contact_b, reason, strength) VALUES ($1, 'contact', $2, $3, 'email', 'possible')`, [acc, x, y])
    await db.query(`INSERT INTO leads (account_id, contact_id) VALUES ($1, $2), ($1, $3)`, [acc, keep, remove])
    const { r } = await mergeContacts(keep, remove)
    expect(await count(`flow_runs WHERE contact_id = $1 AND status = 'active'`, [keep])).toBe(1)
    expect(await count(`flow_runs WHERE contact_id = $1 AND status = 'cancelled'`, [keep])).toBe(1)
    expect(await count(`duplicate_suggestions WHERE kind = 'contact' AND $1 IN (contact_a, contact_b) AND $2 IN (contact_a, contact_b)`, [keep, other])).toBe(1)
    expect(r.lead_pairs).toBe(1)
    expect(await count(`duplicate_suggestions WHERE kind = 'lead' AND reason = 'lead_link'`)).toBe(1)
  })
})

describe('merge_leads', () => {
  const s1 = '00000000-0000-0000-0000-0000000000a1'
  const s2 = '00000000-0000-0000-0000-0000000000a2'
  const o1 = '00000000-0000-0000-0000-0000000000b1'
  const d1 = '00000000-0000-0000-0000-0000000000c1'
  const d2 = '00000000-0000-0000-0000-0000000000c2'

  async function lead(f: Record<string, unknown>): Promise<string> {
    const keys = Object.keys(f)
    return (await one<{ id: string }>(`INSERT INTO leads (account_id, ${keys.join(', ')}) VALUES ($1, ${keys.map((_, i) => `$${i + 2}`).join(', ')}) RETURNING id`, [acc, ...Object.values(f)])).id
  }

  it('asks when stage, owner or deal differ, and never drops a deal', async () => {
    const a = await lead({ stage_id: s1, owner_id: o1, deal_id: d1, name: 'A' })
    const b = await lead({ stage_id: s2, owner_id: null, deal_id: d2, phone: '+8801712345678', answers: '{"q":"1"}' })
    await db.query(`INSERT INTO deals (id, title) VALUES ($1, 'one'), ($2, 'two')`, [d1, d2])
    await db.query(`INSERT INTO lead_events (lead_id, account_id, kind) VALUES ($1, $2, 'created')`, [b, acc])
    await db.query(`INSERT INTO calls (lead_id) VALUES ($1)`, [b])
    await expect(mergeLeads(a, b)).rejects.toThrow(/merge_choose_stage/)
    await expect(mergeLeads(a, b, { stage_id: s2 })).rejects.toThrow(/merge_choose_owner/)
    await expect(mergeLeads(a, b, { stage_id: s2, owner_id: o1 })).rejects.toThrow(/merge_choose_deal/)
    await expect(mergeLeads(a, b, { stage_id: '00000000-0000-0000-0000-0000000000ff', owner_id: o1, deal_id: d1 })).rejects.toThrow(/merge_bad_choice/)
    await mergeLeads(a, b, { stage_id: s2, owner_id: o1, deal_id: d1 })
    const k = await one<Record<string, unknown>>(`SELECT * FROM leads WHERE id = $1`, [a])
    expect(k).toMatchObject({ stage_id: s2, owner_id: o1, deal_id: d1, name: 'A', phone: '+8801712345678', secondary_phone: null, answers: { q: '1' } })
    expect(await count(`deals`)).toBe(2)
    expect(await count(`lead_events WHERE lead_id = $1`, [a])).toBe(2)
    expect(await count(`calls WHERE lead_id = $1`, [a])).toBe(1)
    expect(await count(`leads`)).toBe(1)
  })

  it('refuses leads of two different contacts', async () => {
    const c1 = await contact({ phone: '1111111111' })
    const c2 = await contact({ phone: '2222222222' })
    const a = await lead({ contact_id: c1 })
    const b = await lead({ contact_id: c2 })
    await expect(mergeLeads(a, b)).rejects.toThrow(/merge_lead_contacts_differ/)
  })

  it("gives a lead with no contact the other lead's contact", async () => {
    const c = await contact({ phone: '+8801712345678' })
    const a = await lead({ stage_id: s1 })
    const b = await lead({ stage_id: s1, contact_id: c })
    await mergeLeads(a, b)
    expect((await one<{ contact_id: string }>(`SELECT contact_id FROM leads WHERE id = $1`, [a])).contact_id).toBe(c)
  })
})
