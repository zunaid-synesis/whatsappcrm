-- ============================================================
-- 077: Custom branding per workspace (Settings → Branding).
--
-- One row per account. Members read their own workspace's row (the
-- app renders it into every page); writes go through the admin-only
-- API with the service role, so there are no write policies.
--
-- Logos live in the public `branding` bucket as logos/<random uuid>.<ext>
-- (random so a logo URL doesn't reveal the workspace id).
-- Public because the sign-in page and the installable-app manifest
-- show the logo before anyone is signed in. Uploads go through the
-- API (service role), so the bucket has no client write policies.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.account_branding (
  account_id UUID PRIMARY KEY REFERENCES public.accounts(id) ON DELETE CASCADE,
  app_name TEXT CHECK (app_name IS NULL OR char_length(app_name) BETWEEN 1 AND 60),
  logo_url TEXT CHECK (logo_url IS NULL OR char_length(logo_url) <= 1000),
  brand_color TEXT CHECK (brand_color IS NULL OR brand_color ~ '^#[0-9a-fA-F]{6}$'),
  chrome_color TEXT CHECK (chrome_color IS NULL OR chrome_color ~ '^#[0-9a-fA-F]{6}$'),
  default_mode TEXT CHECK (default_mode IS NULL OR default_mode IN ('light', 'dark', 'system')),
  font TEXT CHECK (font IS NULL OR font IN (
    'inter', 'roboto', 'open-sans', 'lato', 'poppins', 'nunito', 'hind-siliguri'
  )),
  font_scale TEXT CHECK (font_scale IS NULL OR font_scale IN ('sm', 'md', 'lg', 'xl')),
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.account_branding ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS account_branding_select ON public.account_branding;
CREATE POLICY account_branding_select ON public.account_branding
  FOR SELECT USING (is_account_member(account_id));

REVOKE ALL ON public.account_branding FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.account_branding FROM authenticated;
GRANT SELECT ON public.account_branding TO authenticated;
GRANT ALL ON public.account_branding TO service_role;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'branding',
  'branding',
  TRUE,
  1048576, -- 1 MB
  ARRAY['image/png', 'image/jpeg', 'image/webp']
)
ON CONFLICT (id) DO UPDATE
SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;
