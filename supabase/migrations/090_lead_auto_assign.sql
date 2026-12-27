-- Leads from chats and round-robin assignment.
--
--  accounts.leads_from_chats: every new chat (first customer message on
--    WhatsApp or Messenger) is added as a lead in the first stage, so the
--    team can drop the ones that aren't prospects.
--  accounts.lead_round_robin: new leads without an owner are given to the
--    next person in the rotation. lead_round_robin_members picks who is in
--    it (NULL or empty = every owner, admin and agent);
--    lead_round_robin_last is whoever got the last one.
--  leads.source: a 'chat' source.
--  next_lead_owner(account): the next person, taken atomically.

ALTER TABLE public.accounts ADD COLUMN IF NOT EXISTS leads_from_chats BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE public.accounts ADD COLUMN IF NOT EXISTS lead_round_robin BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE public.accounts ADD COLUMN IF NOT EXISTS lead_round_robin_members UUID[];
ALTER TABLE public.accounts ADD COLUMN IF NOT EXISTS lead_round_robin_last UUID;

ALTER TABLE public.leads DROP CONSTRAINT IF EXISTS leads_source_check;
ALTER TABLE public.leads ADD CONSTRAINT leads_source_check
  CHECK (source IN ('manual', 'import', 'facebook', 'google_sheet', 'api', 'chat'));

CREATE OR REPLACE FUNCTION public.next_lead_owner(p_account_id UUID)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_members UUID[];
  v_last UUID;
  v_pool UUID[];
  v_pos INT;
  v_next UUID;
BEGIN
  -- Lock the account row so two new leads at once get different people.
  SELECT lead_round_robin_members, lead_round_robin_last
    INTO v_members, v_last
    FROM accounts
   WHERE id = p_account_id AND lead_round_robin
   FOR UPDATE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT array_agg(p.user_id ORDER BY p.created_at, p.user_id)
    INTO v_pool
    FROM profiles p
   WHERE p.account_id = p_account_id
     AND p.user_id IS NOT NULL
     AND p.account_role IN ('owner', 'admin', 'agent')
     AND (v_members IS NULL OR cardinality(v_members) = 0 OR p.user_id = ANY (v_members));

  IF v_pool IS NULL OR cardinality(v_pool) = 0 THEN
    RETURN NULL;
  END IF;

  v_pos := array_position(v_pool, v_last);
  IF v_pos IS NULL OR v_pos >= cardinality(v_pool) THEN
    v_next := v_pool[1];
  ELSE
    v_next := v_pool[v_pos + 1];
  END IF;

  UPDATE accounts SET lead_round_robin_last = v_next WHERE id = p_account_id;
  RETURN v_next;
END;
$$;

REVOKE ALL ON FUNCTION public.next_lead_owner(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.next_lead_owner(UUID) TO service_role;
