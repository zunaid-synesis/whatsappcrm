-- Sprint 13: one customer view.
--
--  contact_notes becomes the one place for notes about a customer, from
--  the chat, the lead drawer and the after-call card:
--    pinned      shown first everywhere
--    updated_at  set when the author edits it
--    lead_id     the lead the note was written on (if any)
--    source      where it was written: chat, lead or call

ALTER TABLE public.contact_notes
  ADD COLUMN IF NOT EXISTS pinned BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS lead_id UUID REFERENCES public.leads(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'chat';

ALTER TABLE public.contact_notes DROP CONSTRAINT IF EXISTS contact_notes_source_check;
ALTER TABLE public.contact_notes ADD CONSTRAINT contact_notes_source_check
  CHECK (source IN ('chat', 'lead', 'call'));

-- Notes written by the after-call card (Sprint 12) start with the phone sign.
UPDATE public.contact_notes SET source = 'call' WHERE source = 'chat' AND note_text LIKE '📞%';

CREATE INDEX IF NOT EXISTS contact_notes_contact_idx
  ON public.contact_notes (contact_id, pinned DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS contact_notes_lead_idx
  ON public.contact_notes (lead_id) WHERE lead_id IS NOT NULL;

-- Notes written on a lead that has a contact move into contact_notes, so
-- the chat, the contact page and the lead drawer show the same notes.
-- (Leads without a contact keep their notes in the lead's history.)
WITH moved AS (
  INSERT INTO public.contact_notes (contact_id, account_id, user_id, note_text, created_at, lead_id, source)
  SELECT l.contact_id, e.account_id, e.user_id, e.body, e.created_at, e.lead_id, 'lead'
  FROM public.lead_events e
  JOIN public.leads l ON l.id = e.lead_id
  WHERE e.kind = 'note' AND l.contact_id IS NOT NULL AND e.user_id IS NOT NULL AND e.body IS NOT NULL
  RETURNING lead_id, created_at, note_text
)
DELETE FROM public.lead_events e
USING moved m
WHERE e.kind = 'note' AND e.lead_id = m.lead_id AND e.created_at = m.created_at AND e.body = m.note_text;
