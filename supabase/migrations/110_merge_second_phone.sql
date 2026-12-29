-- Duplicates merge: edited values, and a second phone so nothing is lost.
-- * contacts / leads get secondary_phone.
-- * Merging into a WhatsApp chat no longer stops when another number is chosen: the main phone
--   stays the chat's number and the chosen number is kept as the second phone.
-- * The number not kept as the main phone is kept as the second phone.

ALTER TABLE public.contacts ADD COLUMN IF NOT EXISTS secondary_phone TEXT;
ALTER TABLE public.contacts DROP CONSTRAINT IF EXISTS contacts_secondary_phone_len;
ALTER TABLE public.contacts ADD CONSTRAINT contacts_secondary_phone_len CHECK (secondary_phone IS NULL OR char_length(secondary_phone) <= 40);
ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS secondary_phone TEXT;
ALTER TABLE public.leads DROP CONSTRAINT IF EXISTS leads_secondary_phone_len;
ALTER TABLE public.leads ADD CONSTRAINT leads_secondary_phone_len CHECK (secondary_phone IS NULL OR char_length(secondary_phone) <= 40);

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
  second_phone TEXT;
  wa_digits TEXT;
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
  -- A WhatsApp chat stays tied to its number: the main phone stays the chat's number and
  -- the other number is kept as the second phone (migration 110; the merge no longer stops).
  wa_digits := CASE WHEN k_wa THEN k.phone_normalized WHEN r_wa THEN r.phone_normalized END;
  IF NOT same_wa AND wa_digits IS NOT NULL AND regexp_replace(new_phone, '\D', '', 'g') <> wa_digits THEN
    second_phone := NULLIF(btrim(new_phone), '');
    new_phone := CASE WHEN k_wa THEN k.phone ELSE r.phone END;
  END IF;
  -- Nothing lost: a number not kept as the main phone becomes the second phone (if there is room).
  second_phone := COALESCE(
    second_phone,
    NULLIF(btrim(COALESCE(p_fields->>'secondary_phone', '')), ''),
    k.secondary_phone,
    CASE WHEN NULLIF(k.phone, '') IS NOT NULL AND regexp_replace(k.phone, '\D', '', 'g') <> regexp_replace(new_phone, '\D', '', 'g') THEN k.phone END,
    CASE WHEN NULLIF(r.phone, '') IS NOT NULL AND regexp_replace(r.phone, '\D', '', 'g') <> regexp_replace(new_phone, '\D', '', 'g') THEN r.phone END,
    r.secondary_phone
  );
  IF second_phone IS NOT NULL AND regexp_replace(second_phone, '\D', '', 'g') = regexp_replace(new_phone, '\D', '', 'g') THEN second_phone := NULL; END IF;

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
    secondary_phone = left(second_phone, 40),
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
    -- Nothing lost: the number not kept as the main phone becomes the second phone.
    secondary_phone = left((
      SELECT x FROM unnest(ARRAY[NULLIF(btrim(COALESCE(p_fields->>'secondary_phone', '')), ''), k.secondary_phone, k.phone, r.phone, r.secondary_phone]) AS x
      WHERE x IS NOT NULL AND btrim(x) <> ''
        AND regexp_replace(x, '\D', '', 'g') <> regexp_replace(COALESCE(CASE WHEN p_fields ? 'phone' THEN p_fields->>'phone' ELSE COALESCE(k.phone, r.phone) END, ''), '\D', '', 'g')
      LIMIT 1
    ), 40),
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

REVOKE ALL ON FUNCTION public.merge_contacts(UUID, UUID, UUID, JSONB, UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.merge_leads(UUID, UUID, UUID, JSONB, UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.merge_contacts(UUID, UUID, UUID, JSONB, UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.merge_leads(UUID, UUID, UUID, JSONB, UUID, UUID) TO service_role;
