-- App users: search any field (profile properties, event names, event properties).
-- Times read from Mixpanel are corrected by the next sync (the project time zone is now used), not here.

CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;

-- What this person did: distinct event names, property names and short property values (kept by the sync).
ALTER TABLE public.app_users ADD COLUMN IF NOT EXISTS event_search TEXT NOT NULL DEFAULT '';
ALTER TABLE public.app_users DROP CONSTRAINT IF EXISTS app_users_event_search_len;
ALTER TABLE public.app_users ADD CONSTRAINT app_users_event_search_len CHECK (char_length(event_search) <= 20000);

-- One text to search: name, email, phone, id, every profile property and the event summary.
ALTER TABLE public.app_users ADD COLUMN IF NOT EXISTS search_text TEXT GENERATED ALWAYS AS (
  lower(
    coalesce(name, '') || ' ' || coalesce(email, '') || ' ' || coalesce(phone, '') || ' ' || external_id || ' ' ||
    properties::text || ' ' || event_search
  )
) STORED;

CREATE INDEX IF NOT EXISTS idx_app_users_search ON public.app_users USING gin (search_text extensions.gin_trgm_ops);

-- Rebuild the event summary for some app users (called by the sync after storing events).
CREATE OR REPLACE FUNCTION public.refresh_app_user_event_search(p_ids UUID[])
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  n INTEGER;
BEGIN
  WITH words AS (
    SELECT e.app_user_id, z.w
    FROM public.app_user_events e
    CROSS JOIN LATERAL (
      SELECT e.name AS w
      UNION
      SELECT k FROM jsonb_each_text(CASE WHEN jsonb_typeof(e.properties) = 'object' THEN e.properties ELSE '{}'::jsonb END) AS p(k, v)
      UNION
      SELECT v FROM jsonb_each_text(CASE WHEN jsonb_typeof(e.properties) = 'object' THEN e.properties ELSE '{}'::jsonb END) AS p(k, v)
      WHERE v IS NOT NULL AND char_length(v) BETWEEN 1 AND 200
    ) z
    WHERE e.app_user_id = ANY (p_ids)
  ),
  agg AS (
    SELECT app_user_id, left(string_agg(DISTINCT w, ' | '), 20000) AS t FROM words GROUP BY app_user_id
  )
  UPDATE public.app_users u SET event_search = coalesce(a.t, '')
  FROM (SELECT id FROM public.app_users WHERE id = ANY (p_ids)) x
  LEFT JOIN agg a ON a.app_user_id = x.id
  WHERE u.id = x.id AND u.event_search IS DISTINCT FROM coalesce(a.t, '');
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$$;

REVOKE ALL ON FUNCTION public.refresh_app_user_event_search(UUID[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_app_user_event_search(UUID[]) TO service_role;
