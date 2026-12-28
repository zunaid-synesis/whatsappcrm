-- Duplicate detection and merging.
--
-- Part 1: a workspace default country for reading phone numbers
-- ("01712345678" = +8801712345678 in Bangladesh). NULL = no national
-- rules (only numbers with + or 00 are read as international).

ALTER TABLE public.accounts ADD COLUMN IF NOT EXISTS default_country TEXT DEFAULT 'BD';
ALTER TABLE public.accounts DROP CONSTRAINT IF EXISTS accounts_default_country_check;
ALTER TABLE public.accounts ADD CONSTRAINT accounts_default_country_check
  CHECK (default_country IS NULL OR default_country IN ('BD'));
