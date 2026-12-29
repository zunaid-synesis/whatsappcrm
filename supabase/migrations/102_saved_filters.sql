-- CC8: saved filters for the Filters menu.
--
-- A filter is groups of conditions joined by AND / OR (the definition is
-- checked by the app before saving). Each person keeps their own; a filter
-- marked shared shows for everyone in the workspace who may use filters.
-- Results are always limited to the leads the viewer may see, so sharing
-- a filter never shares leads.

CREATE TABLE IF NOT EXISTS public.saved_filters (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id  UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  owner_id    UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  name        TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
  definition  JSONB NOT NULL CHECK (jsonb_typeof(definition) = 'object' AND pg_column_size(definition) <= 65536),
  shared      BOOLEAN NOT NULL DEFAULT false,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_saved_filters_account ON public.saved_filters(account_id, owner_id);

ALTER TABLE public.saved_filters ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS saved_filters_select ON public.saved_filters;
CREATE POLICY saved_filters_select ON public.saved_filters FOR SELECT USING (
  public.is_account_member(account_id)
  AND (owner_id = auth.uid() OR (shared AND public.has_permission(account_id, 'leads.filter')))
);
REVOKE ALL ON public.saved_filters FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.saved_filters FROM authenticated;
GRANT SELECT ON public.saved_filters TO authenticated;
GRANT ALL ON public.saved_filters TO service_role;
