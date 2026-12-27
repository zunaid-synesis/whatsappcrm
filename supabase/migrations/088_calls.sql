-- Sprint 12: calling workflow.
--
--  calls: one row per Call click (softphone, phone, phone system), filled
--    in by the after-call card with an outcome, a note and a follow-up.
--  account_calling.call_outcomes: the workspace's outcome buttons.
--  leads.follow_up_notified_at: the follow-up reminder push was sent for
--    the current follow_up_at (cleared when the follow-up changes).
--  lead_events: a 'call' kind for the lead's history.

CREATE TABLE IF NOT EXISTS public.calls (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  contact_id UUID REFERENCES public.contacts(id) ON DELETE SET NULL,
  lead_id UUID REFERENCES public.leads(id) ON DELETE SET NULL,
  conversation_id UUID REFERENCES public.conversations(id) ON DELETE SET NULL,
  method TEXT NOT NULL CHECK (method IN ('softphone', 'phone', 'integration')),
  number TEXT CHECK (number IS NULL OR char_length(number) <= 40),
  outcome TEXT CHECK (outcome IS NULL OR char_length(outcome) <= 40),
  outcome_label TEXT CHECK (outcome_label IS NULL OR char_length(outcome_label) <= 60),
  connected BOOLEAN,
  positive BOOLEAN,
  note TEXT CHECK (note IS NULL OR char_length(note) <= 5000),
  follow_up_at TIMESTAMPTZ,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  logged_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_calls_account_started ON public.calls(account_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_calls_user_started ON public.calls(user_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_calls_lead ON public.calls(lead_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_calls_contact ON public.calls(contact_id, started_at DESC);

ALTER TABLE public.calls ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS calls_select ON public.calls;
CREATE POLICY calls_select ON public.calls FOR SELECT USING (public.is_account_member(account_id));
REVOKE ALL ON public.calls FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.calls FROM authenticated;
GRANT SELECT ON public.calls TO authenticated;
GRANT ALL ON public.calls TO service_role;

ALTER TABLE public.account_calling ADD COLUMN IF NOT EXISTS call_outcomes JSONB;
GRANT SELECT (call_outcomes) ON public.account_calling TO authenticated;

ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS follow_up_notified_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_leads_follow_up_due
  ON public.leads(follow_up_at) WHERE follow_up_at IS NOT NULL AND follow_up_notified_at IS NULL;

ALTER TABLE public.lead_events DROP CONSTRAINT IF EXISTS lead_events_kind_check;
ALTER TABLE public.lead_events ADD CONSTRAINT lead_events_kind_check
  CHECK (kind IN ('created', 'stage', 'owner', 'note', 'converted', 'repeat', 'edited', 'call'));

-- Follow-up reminders show in the notification list too.
ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_type_check
  CHECK (type IN ('conversation_assigned', 'meeting_booked', 'meeting_rescheduled', 'meeting_cancelled', 'lead_new', 'lead_follow_up'));
