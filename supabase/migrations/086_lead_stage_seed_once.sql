-- Sprint 10 fix: the default lead stages could be created twice when two
-- requests found a workspace without stages at the same moment.
--
-- 1. Remove the duplicates already created (same name in one workspace):
--    keep the first, move its twin's leads onto it, renumber positions.
-- 2. seed_key marks a default stage; one per key per workspace, so a
--    second seeding attempt is ignored by the database.

WITH ranked AS (
  SELECT id, account_id, lower(name) AS lname,
         first_value(id) OVER (PARTITION BY account_id, lower(name) ORDER BY position, created_at, id) AS keep_id
  FROM public.lead_stages
)
UPDATE public.leads l
SET stage_id = r.keep_id
FROM ranked r
WHERE l.stage_id = r.id AND r.id <> r.keep_id;

WITH ranked AS (
  SELECT id,
         first_value(id) OVER (PARTITION BY account_id, lower(name) ORDER BY position, created_at, id) AS keep_id
  FROM public.lead_stages
)
DELETE FROM public.lead_stages s
USING ranked r
WHERE s.id = r.id AND r.id <> r.keep_id;

WITH ordered AS (
  SELECT id, row_number() OVER (PARTITION BY account_id ORDER BY position, created_at, id) - 1 AS pos
  FROM public.lead_stages
)
UPDATE public.lead_stages s SET position = o.pos FROM ordered o WHERE s.id = o.id AND s.position <> o.pos;

ALTER TABLE public.lead_stages ADD COLUMN IF NOT EXISTS seed_key TEXT;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'lead_stages_seed_key_unique') THEN
    ALTER TABLE public.lead_stages ADD CONSTRAINT lead_stages_seed_key_unique UNIQUE (account_id, seed_key);
  END IF;
END $$;
