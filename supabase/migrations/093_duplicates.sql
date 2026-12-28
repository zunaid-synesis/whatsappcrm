-- Duplicate detection and merging.
--
-- Part 1: a workspace default country for reading phone numbers
-- ("01712345678" = +8801712345678 in Bangladesh). NULL = no national
-- rules (only numbers with + or 00 are read as international).

ALTER TABLE public.accounts ADD COLUMN IF NOT EXISTS default_country TEXT DEFAULT 'BD';
ALTER TABLE public.accounts DROP CONSTRAINT IF EXISTS accounts_default_country_check;
ALTER TABLE public.accounts ADD CONSTRAINT accounts_default_country_check
  CHECK (default_country IS NULL OR default_country IN ('BD'));

-- Part 2: duplicate suggestions. One row per pair of contacts or pair of
-- leads, stored once (a < b). Records are referenced with real foreign
-- keys so a deleted record takes its suggestions with it.
CREATE TABLE IF NOT EXISTS public.duplicate_suggestions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('contact', 'lead')),
  contact_a UUID REFERENCES public.contacts(id) ON DELETE CASCADE,
  contact_b UUID REFERENCES public.contacts(id) ON DELETE CASCADE,
  lead_a UUID REFERENCES public.leads(id) ON DELETE CASCADE,
  lead_b UUID REFERENCES public.leads(id) ON DELETE CASCADE,
  reason TEXT NOT NULL CHECK (reason IN ('phone', 'shared_phone', 'email', 'role_email', 'chat_phone', 'chat_email', 'lead_link')),
  strength TEXT NOT NULL CHECK (strength IN ('strong', 'possible')),
  confidence SMALLINT NOT NULL DEFAULT 50 CHECK (confidence BETWEEN 0 AND 100),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'merged', 'not_duplicate')),
  -- Phone/email keys of both records when suggested: a pair marked "not a
  -- duplicate" is suggested again only when these change.
  signature TEXT NOT NULL DEFAULT '',
  detail JSONB NOT NULL DEFAULT '{}'::jsonb,
  -- AI's one-line reason and suggested record to keep (possible matches).
  ai_reason TEXT,
  ai_keep UUID,
  snoozed_until TIMESTAMPTZ,
  decided_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  decided_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT duplicate_suggestions_pair_check CHECK (
    (kind = 'contact' AND contact_a IS NOT NULL AND contact_b IS NOT NULL AND contact_a < contact_b AND lead_a IS NULL AND lead_b IS NULL)
    OR (kind = 'lead' AND lead_a IS NOT NULL AND lead_b IS NOT NULL AND lead_a < lead_b AND contact_a IS NULL AND contact_b IS NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS duplicate_suggestions_contact_pair
  ON public.duplicate_suggestions (account_id, contact_a, contact_b) WHERE kind = 'contact';
CREATE UNIQUE INDEX IF NOT EXISTS duplicate_suggestions_lead_pair
  ON public.duplicate_suggestions (account_id, lead_a, lead_b) WHERE kind = 'lead';
CREATE INDEX IF NOT EXISTS duplicate_suggestions_open
  ON public.duplicate_suggestions (account_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS duplicate_suggestions_contact_b ON public.duplicate_suggestions (contact_b) WHERE contact_b IS NOT NULL;
CREATE INDEX IF NOT EXISTS duplicate_suggestions_lead_b ON public.duplicate_suggestions (lead_b) WHERE lead_b IS NOT NULL;

-- Members read; every change goes through the server (service role).
ALTER TABLE public.duplicate_suggestions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS duplicate_suggestions_select ON public.duplicate_suggestions;
CREATE POLICY duplicate_suggestions_select ON public.duplicate_suggestions
  FOR SELECT USING (public.is_account_member(account_id));

-- Lead phone lookups in any saved spelling.
CREATE INDEX IF NOT EXISTS leads_account_phone ON public.leads (account_id, phone) WHERE phone IS NOT NULL;
CREATE INDEX IF NOT EXISTS leads_account_email_lower ON public.leads (account_id, lower(email)) WHERE email IS NOT NULL;
CREATE INDEX IF NOT EXISTS contacts_account_email_lower ON public.contacts (account_id, lower(email)) WHERE email IS NOT NULL;

-- Part 5: merging safely.
--
-- One conversation per contact PER CHANNEL (was one per contact, 036), so
-- a person merged across WhatsApp and Messenger keeps both threads. The
-- new index is built before the old one goes, so there is no gap.
CREATE UNIQUE INDEX IF NOT EXISTS idx_conversations_account_contact_channel
  ON public.conversations (account_id, contact_id, channel);
DROP INDEX IF EXISTS public.idx_conversations_account_contact;

-- Audit log: who merged what, with a full copy of the removed record.
CREATE TABLE IF NOT EXISTS public.merge_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('contact', 'lead')),
  kept_id UUID NOT NULL,
  removed_id UUID NOT NULL,
  removed_record JSONB NOT NULL,
  kept_before JSONB NOT NULL,
  choices JSONB NOT NULL DEFAULT '{}'::jsonb,
  moved JSONB NOT NULL DEFAULT '{}'::jsonb,
  suggestion_id UUID,
  merged_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS merge_log_account ON public.merge_log (account_id, created_at DESC);
ALTER TABLE public.merge_log ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS merge_log_select ON public.merge_log;
CREATE POLICY merge_log_select ON public.merge_log FOR SELECT USING (public.is_account_member(account_id));

-- Re-point every foreign key to `p_table` from the removed row to the kept
-- one, found from the catalog so a table added later is never missed.
-- Tables in p_skip are handled by the caller.
CREATE OR REPLACE FUNCTION public.merge_move_refs(p_table REGCLASS, p_keep UUID, p_remove UUID, p_skip TEXT[])
RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  fk RECORD;
  n INT;
  moved JSONB := '{}'::jsonb;
BEGIN
  FOR fk IN
    SELECT c.conrelid::regclass AS src, a.attname AS col
    FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
    WHERE c.contype = 'f' AND c.confrelid = p_table AND array_length(c.conkey, 1) = 1
      AND NOT (c.conrelid::regclass::text = ANY (p_skip))
  LOOP
    EXECUTE format('UPDATE %s SET %I = $1 WHERE %I = $2', fk.src, fk.col, fk.col) USING p_keep, p_remove;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n > 0 THEN moved := moved || jsonb_build_object(fk.src::text || '.' || fk.col, n); END IF;
  END LOOP;
  RETURN moved;
END;
$$;

-- Move open duplicate suggestions about the removed record to the kept one.
CREATE OR REPLACE FUNCTION public.merge_repoint_suggestions(p_account_id UUID, p_kind TEXT, p_keep UUID, p_remove UUID)
RETURNS VOID
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF p_kind = 'contact' THEN
    INSERT INTO duplicate_suggestions (account_id, kind, contact_a, contact_b, reason, strength, confidence, status, signature, detail)
    SELECT account_id, 'contact', LEAST(p_keep, other), GREATEST(p_keep, other), reason, strength, confidence, status, '', detail
    FROM (
      SELECT s.*, CASE WHEN s.contact_a = p_remove THEN s.contact_b ELSE s.contact_a END AS other
      FROM duplicate_suggestions s
      WHERE s.account_id = p_account_id AND s.kind = 'contact' AND p_remove IN (s.contact_a, s.contact_b)
    ) x
    WHERE other <> p_keep
    ON CONFLICT (account_id, contact_a, contact_b) WHERE kind = 'contact' DO NOTHING;
  ELSE
    INSERT INTO duplicate_suggestions (account_id, kind, lead_a, lead_b, reason, strength, confidence, status, signature, detail)
    SELECT account_id, 'lead', LEAST(p_keep, other), GREATEST(p_keep, other), reason, strength, confidence, status, '', detail
    FROM (
      SELECT s.*, CASE WHEN s.lead_a = p_remove THEN s.lead_b ELSE s.lead_a END AS other
      FROM duplicate_suggestions s
      WHERE s.account_id = p_account_id AND s.kind = 'lead' AND p_remove IN (s.lead_a, s.lead_b)
    ) x
    WHERE other <> p_keep
    ON CONFLICT (account_id, lead_a, lead_b) WHERE kind = 'lead' DO NOTHING;
  END IF;
  -- The removed record's own rows go with it (foreign keys cascade).
END;
$$;

-- Merge two contacts in one transaction. p_fields holds the chosen values
-- (name, phone, email, company) and same_whatsapp = true when code found
-- the two numbers are one number in different formats. Sends nothing,
-- runs no automation and changes no owner or assignee.
CREATE OR REPLACE FUNCTION public.merge_contacts(
  p_account_id UUID, p_keep_id UUID, p_remove_id UUID, p_fields JSONB, p_user_id UUID, p_suggestion_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  k contacts%ROWTYPE;
  r contacts%ROWTYPE;
  rc RECORD;
  kc UUID;
  moved JSONB := '{}'::jsonb;
  removed_copy JSONB;
  same_wa BOOLEAN := COALESCE((p_fields->>'same_whatsapp')::boolean, false);
  k_wa BOOLEAN;
  r_wa BOOLEAN;
  new_phone TEXT;
  lead_pairs INT := 0;
BEGIN
  IF p_keep_id = p_remove_id THEN RAISE EXCEPTION 'merge_same'; END IF;
  -- Lock both rows in id order: a second merge of either waits, then finds it gone.
  PERFORM 1 FROM contacts WHERE id IN (p_keep_id, p_remove_id) AND account_id = p_account_id ORDER BY id FOR UPDATE;
  SELECT * INTO k FROM contacts WHERE id = p_keep_id AND account_id = p_account_id;
  SELECT * INTO r FROM contacts WHERE id = p_remove_id AND account_id = p_account_id;
  IF k.id IS NULL OR r.id IS NULL THEN RAISE EXCEPTION 'merge_not_found'; END IF;

  -- Two different ids of the same kind are two people (or two numbers): stop.
  IF k.wa_user_id IS NOT NULL AND r.wa_user_id IS NOT NULL AND k.wa_user_id <> r.wa_user_id THEN RAISE EXCEPTION 'merge_two_whatsapp'; END IF;
  IF k.messenger_psid IS NOT NULL AND r.messenger_psid IS NOT NULL AND k.messenger_psid <> r.messenger_psid THEN RAISE EXCEPTION 'merge_two_messenger'; END IF;
  k_wa := EXISTS (SELECT 1 FROM conversations WHERE contact_id = p_keep_id AND channel = 'whatsapp');
  r_wa := EXISTS (SELECT 1 FROM conversations WHERE contact_id = p_remove_id AND channel = 'whatsapp');
  IF k_wa AND r_wa AND k.phone_normalized <> r.phone_normalized AND NOT same_wa THEN RAISE EXCEPTION 'merge_two_whatsapp'; END IF;

  new_phone := CASE WHEN p_fields ? 'phone' THEN COALESCE(p_fields->>'phone', '') ELSE COALESCE(NULLIF(k.phone, ''), r.phone, '') END;
  -- A WhatsApp chat stays tied to its number.
  IF NOT same_wa AND (
       (k_wa AND regexp_replace(new_phone, '\D', '', 'g') <> k.phone_normalized)
    OR (r_wa AND NOT k_wa AND regexp_replace(new_phone, '\D', '', 'g') <> r.phone_normalized)
  ) THEN RAISE EXCEPTION 'merge_whatsapp_phone'; END IF;

  removed_copy := to_jsonb(r) || jsonb_build_object(
    'tags', (SELECT COALESCE(jsonb_agg(tag_id), '[]'::jsonb) FROM contact_tags WHERE contact_id = p_remove_id),
    'custom_values', (SELECT COALESCE(jsonb_object_agg(custom_field_id, value), '{}'::jsonb) FROM contact_custom_values WHERE contact_id = p_remove_id)
  );

  -- Free the unique identity columns before giving them to the kept record.
  UPDATE contacts SET phone = '', wa_user_id = NULL, messenger_psid = NULL WHERE id = p_remove_id;
  UPDATE contacts SET
    name = CASE WHEN p_fields ? 'name' THEN NULLIF(btrim(p_fields->>'name'), '') ELSE COALESCE(k.name, r.name) END,
    email = CASE WHEN p_fields ? 'email' THEN NULLIF(lower(btrim(p_fields->>'email')), '') ELSE COALESCE(k.email, r.email) END,
    company = CASE WHEN p_fields ? 'company' THEN NULLIF(btrim(p_fields->>'company'), '') ELSE COALESCE(k.company, r.company) END,
    phone = new_phone,
    wa_user_id = COALESCE(k.wa_user_id, r.wa_user_id),
    wa_parent_user_id = COALESCE(k.wa_parent_user_id, r.wa_parent_user_id),
    wa_username = COALESCE(k.wa_username, r.wa_username),
    messenger_psid = COALESCE(k.messenger_psid, r.messenger_psid),
    avatar_url = COALESCE(k.avatar_url, r.avatar_url),
    referral_source = COALESCE(k.referral_source, r.referral_source),
    referral_received_at = COALESCE(k.referral_received_at, r.referral_received_at)
  WHERE id = p_keep_id;

  -- Tags and custom values: the kept record's own win, missing ones are added.
  INSERT INTO contact_tags (contact_id, tag_id)
    SELECT p_keep_id, tag_id FROM contact_tags WHERE contact_id = p_remove_id
    ON CONFLICT (contact_id, tag_id) DO NOTHING;
  DELETE FROM contact_tags WHERE contact_id = p_remove_id;
  UPDATE contact_custom_values SET contact_id = p_keep_id
    WHERE contact_id = p_remove_id
      AND custom_field_id NOT IN (SELECT custom_field_id FROM contact_custom_values WHERE contact_id = p_keep_id);
  DELETE FROM contact_custom_values WHERE contact_id = p_remove_id;

  -- Conversations: one per channel. Same channel on both = one thread.
  FOR rc IN SELECT * FROM conversations WHERE contact_id = p_remove_id LOOP
    kc := NULL;
    SELECT id INTO kc FROM conversations WHERE contact_id = p_keep_id AND account_id = p_account_id AND channel = rc.channel;
    IF kc IS NULL THEN
      UPDATE conversations SET contact_id = p_keep_id WHERE id = rc.id;
    ELSE
      moved := moved || merge_move_refs('public.conversations'::regclass, kc, rc.id, ARRAY[]::text[]);
      UPDATE conversations c SET
        last_message_text = CASE WHEN rc.last_message_at > COALESCE(c.last_message_at, '-infinity') THEN rc.last_message_text ELSE c.last_message_text END,
        last_message_at = GREATEST(c.last_message_at, rc.last_message_at),
        unread_count = COALESCE(c.unread_count, 0) + COALESCE(rc.unread_count, 0),
        first_inbound_at = LEAST(c.first_inbound_at, rc.first_inbound_at),
        last_inbound_at = GREATEST(c.last_inbound_at, rc.last_inbound_at),
        last_reply_at = GREATEST(c.last_reply_at, rc.last_reply_at),
        created_at = LEAST(c.created_at, rc.created_at)
      WHERE c.id = kc;
      DELETE FROM conversations WHERE id = rc.id;
    END IF;
  END LOOP;

  -- One active flow run / one pending wait per contact: the removed
  -- record's clashing ones stop (nothing is sent by stopping them).
  UPDATE flow_runs SET status = 'cancelled'
    WHERE contact_id = p_remove_id AND status = 'active'
      AND EXISTS (SELECT 1 FROM flow_runs WHERE contact_id = p_keep_id AND status = 'active');
  UPDATE automation_pending_executions p SET status = 'superseded'
    WHERE p.contact_id = p_remove_id AND p.status = 'pending'
      AND EXISTS (SELECT 1 FROM automation_pending_executions q WHERE q.contact_id = p_keep_id AND q.status = 'pending'
                  AND q.automation_id = p.automation_id AND q.parked_step_id IS NOT DISTINCT FROM p.parked_step_id);

  -- Every other table that points at contacts (leads, deals, calls, notes,
  -- emails, meetings, notifications, broadcasts, automations, flows, ...).
  moved := moved || merge_move_refs('public.contacts'::regclass, p_keep_id, p_remove_id,
    ARRAY['contact_tags', 'contact_custom_values', 'conversations', 'duplicate_suggestions']);

  PERFORM merge_repoint_suggestions(p_account_id, 'contact', p_keep_id, p_remove_id);

  -- Two leads now on one person: ask about them (stage, owner, deal) next.
  INSERT INTO duplicate_suggestions (account_id, kind, lead_a, lead_b, reason, strength, confidence, signature, detail)
    SELECT p_account_id, 'lead', a.id, b.id, 'lead_link', 'strong', 90, '', jsonb_build_object('contact_id', p_keep_id)
    FROM leads a JOIN leads b ON b.contact_id = a.contact_id AND a.id < b.id
    WHERE a.contact_id = p_keep_id AND a.account_id = p_account_id
    ON CONFLICT (account_id, lead_a, lead_b) WHERE kind = 'lead' DO NOTHING;
  GET DIAGNOSTICS lead_pairs = ROW_COUNT;

  INSERT INTO merge_log (account_id, kind, kept_id, removed_id, removed_record, kept_before, choices, moved, suggestion_id, merged_by)
    VALUES (p_account_id, 'contact', p_keep_id, p_remove_id, removed_copy, to_jsonb(k), COALESCE(p_fields, '{}'::jsonb), moved, p_suggestion_id, p_user_id);

  DELETE FROM contacts WHERE id = p_remove_id;
  RETURN jsonb_build_object('kept', p_keep_id, 'removed', p_remove_id, 'moved', moved, 'lead_pairs', lead_pairs);
END;
$$;

-- Merge two leads in one transaction. When stage, owner or linked deal
-- differ the caller must choose (p_fields.stage_id / owner_id / deal_id);
-- the deal not chosen stays in its pipeline, never deleted.
CREATE OR REPLACE FUNCTION public.merge_leads(
  p_account_id UUID, p_keep_id UUID, p_remove_id UUID, p_fields JSONB, p_user_id UUID, p_suggestion_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  k leads%ROWTYPE;
  r leads%ROWTYPE;
  moved JSONB;
  v_stage UUID;
  v_owner UUID;
  v_deal UUID;
BEGIN
  IF p_keep_id = p_remove_id THEN RAISE EXCEPTION 'merge_same'; END IF;
  PERFORM 1 FROM leads WHERE id IN (p_keep_id, p_remove_id) AND account_id = p_account_id ORDER BY id FOR UPDATE;
  SELECT * INTO k FROM leads WHERE id = p_keep_id AND account_id = p_account_id;
  SELECT * INTO r FROM leads WHERE id = p_remove_id AND account_id = p_account_id;
  IF k.id IS NULL OR r.id IS NULL THEN RAISE EXCEPTION 'merge_not_found'; END IF;
  IF k.contact_id IS NOT NULL AND r.contact_id IS NOT NULL AND k.contact_id <> r.contact_id THEN RAISE EXCEPTION 'merge_lead_contacts_differ'; END IF;

  IF k.stage_id IS DISTINCT FROM r.stage_id AND NOT (p_fields ? 'stage_id') THEN RAISE EXCEPTION 'merge_choose_stage'; END IF;
  IF k.owner_id IS DISTINCT FROM r.owner_id AND NOT (p_fields ? 'owner_id') THEN RAISE EXCEPTION 'merge_choose_owner'; END IF;
  IF k.deal_id IS NOT NULL AND r.deal_id IS NOT NULL AND k.deal_id <> r.deal_id AND NOT (p_fields ? 'deal_id') THEN RAISE EXCEPTION 'merge_choose_deal'; END IF;
  v_stage := CASE WHEN p_fields ? 'stage_id' THEN (p_fields->>'stage_id')::uuid ELSE k.stage_id END;
  v_owner := CASE WHEN p_fields ? 'owner_id' THEN NULLIF(p_fields->>'owner_id', '')::uuid ELSE k.owner_id END;
  v_deal := CASE WHEN p_fields ? 'deal_id' THEN NULLIF(p_fields->>'deal_id', '')::uuid ELSE COALESCE(k.deal_id, r.deal_id) END;
  -- Only values one of the two records already had.
  IF v_stage IS DISTINCT FROM k.stage_id AND v_stage IS DISTINCT FROM r.stage_id THEN RAISE EXCEPTION 'merge_bad_choice'; END IF;
  IF v_owner IS DISTINCT FROM k.owner_id AND v_owner IS DISTINCT FROM r.owner_id THEN RAISE EXCEPTION 'merge_bad_choice'; END IF;
  IF v_deal IS DISTINCT FROM k.deal_id AND v_deal IS DISTINCT FROM r.deal_id THEN RAISE EXCEPTION 'merge_bad_choice'; END IF;

  UPDATE leads SET
    name = CASE WHEN p_fields ? 'name' THEN NULLIF(btrim(p_fields->>'name'), '') ELSE COALESCE(k.name, r.name) END,
    phone = CASE WHEN p_fields ? 'phone' THEN NULLIF(btrim(p_fields->>'phone'), '') ELSE COALESCE(k.phone, r.phone) END,
    email = CASE WHEN p_fields ? 'email' THEN NULLIF(lower(btrim(p_fields->>'email')), '') ELSE COALESCE(k.email, r.email) END,
    company = CASE WHEN p_fields ? 'company' THEN NULLIF(btrim(p_fields->>'company'), '') ELSE COALESCE(k.company, r.company) END,
    contact_id = COALESCE(k.contact_id, r.contact_id),
    stage_id = v_stage,
    stage_changed_at = CASE WHEN v_stage = k.stage_id THEN k.stage_changed_at ELSE r.stage_changed_at END,
    owner_id = v_owner,
    claimed_at = CASE WHEN v_owner IS NOT DISTINCT FROM k.owner_id THEN k.claimed_at ELSE r.claimed_at END,
    deal_id = v_deal,
    answers = COALESCE(r.answers, '{}'::jsonb) || COALESCE(k.answers, '{}'::jsonb),
    value = COALESCE(k.value, r.value),
    currency = COALESCE(k.currency, r.currency),
    follow_up_at = LEAST(k.follow_up_at, r.follow_up_at),
    last_activity_at = GREATEST(k.last_activity_at, r.last_activity_at),
    created_at = LEAST(k.created_at, r.created_at),
    updated_at = NOW()
  WHERE id = p_keep_id;

  moved := merge_move_refs('public.leads'::regclass, p_keep_id, p_remove_id, ARRAY['duplicate_suggestions']);
  PERFORM merge_repoint_suggestions(p_account_id, 'lead', p_keep_id, p_remove_id);

  INSERT INTO lead_events (lead_id, account_id, user_id, kind, body)
    VALUES (p_keep_id, p_account_id, p_user_id, 'edited', 'merged:' || COALESCE(r.name, r.phone, r.email, r.id::text));

  INSERT INTO merge_log (account_id, kind, kept_id, removed_id, removed_record, kept_before, choices, moved, suggestion_id, merged_by)
    VALUES (p_account_id, 'lead', p_keep_id, p_remove_id, to_jsonb(r), to_jsonb(k), COALESCE(p_fields, '{}'::jsonb), moved, p_suggestion_id, p_user_id);

  DELETE FROM leads WHERE id = p_remove_id;
  RETURN jsonb_build_object('kept', p_keep_id, 'removed', p_remove_id, 'moved', moved);
END;
$$;

-- Server only: the API checks who may merge what before calling these.
REVOKE ALL ON FUNCTION public.merge_move_refs(REGCLASS, UUID, UUID, TEXT[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.merge_repoint_suggestions(UUID, TEXT, UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.merge_contacts(UUID, UUID, UUID, JSONB, UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.merge_leads(UUID, UUID, UUID, JSONB, UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.merge_contacts(UUID, UUID, UUID, JSONB, UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.merge_leads(UUID, UUID, UUID, JSONB, UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.merge_move_refs(REGCLASS, UUID, UUID, TEXT[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.merge_repoint_suggestions(UUID, TEXT, UUID, UUID) TO service_role;
