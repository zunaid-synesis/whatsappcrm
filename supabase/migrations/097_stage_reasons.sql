-- CC3: a reason for every stage change.
--
--  lead_stage_reasons: the reasons offered when a lead moves. stage_id set =
--    only for moves into that stage; stage_id NULL = offered for every stage
--    (the shared list). Each reason can be switched off without losing the
--    history that used it.
--  accounts.stage_reason_required: when on, a move into a stage that has
--    reasons must pick one.
--  lead_events.reason_id / reason / reason_note: the reason saved with a
--    'stage' event. `reason` keeps the label as it was, so renaming or
--    deleting a reason doesn't change past history.

CREATE TABLE IF NOT EXISTS public.lead_stage_reasons (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id  UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  stage_id    UUID REFERENCES public.lead_stages(id) ON DELETE CASCADE,
  label       TEXT NOT NULL CHECK (char_length(btrim(label)) BETWEEN 1 AND 120),
  enabled     BOOLEAN NOT NULL DEFAULT true,
  position    INTEGER NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_lead_stage_reasons_account ON public.lead_stage_reasons(account_id, stage_id, position);

ALTER TABLE public.accounts ADD COLUMN IF NOT EXISTS stage_reason_required BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.lead_events ADD COLUMN IF NOT EXISTS reason_id UUID REFERENCES public.lead_stage_reasons(id) ON DELETE SET NULL;
ALTER TABLE public.lead_events ADD COLUMN IF NOT EXISTS reason TEXT CHECK (reason IS NULL OR char_length(reason) <= 120);
ALTER TABLE public.lead_events ADD COLUMN IF NOT EXISTS reason_note TEXT CHECK (reason_note IS NULL OR char_length(reason_note) <= 500);
CREATE INDEX IF NOT EXISTS idx_lead_events_reason ON public.lead_events(account_id, reason_id) WHERE reason_id IS NOT NULL;

ALTER TABLE public.lead_stage_reasons ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS lead_stage_reasons_select ON public.lead_stage_reasons;
CREATE POLICY lead_stage_reasons_select ON public.lead_stage_reasons FOR SELECT USING (public.is_account_member(account_id));
REVOKE ALL ON public.lead_stage_reasons FROM anon;
GRANT SELECT ON public.lead_stage_reasons TO authenticated;
GRANT ALL ON public.lead_stage_reasons TO service_role;
