-- CC15: email templates (design view + HTML view), used by single, bulk and automation emails.

-- 1. Templates. Everyone in the account can use them; saving goes through the API (permission email_templates.manage).
CREATE TABLE IF NOT EXISTS public.email_templates (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id  UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  name        TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  subject     TEXT NOT NULL DEFAULT '' CHECK (char_length(subject) <= 500),
  mode        TEXT NOT NULL DEFAULT 'design' CHECK (mode IN ('design', 'html')),
  design      JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (pg_column_size(design) <= 400000),
  html        TEXT NOT NULL DEFAULT '' CHECK (char_length(html) <= 500000),
  text        TEXT NOT NULL DEFAULT '' CHECK (char_length(text) <= 100000),
  created_by  UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_by  UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_email_templates_account ON public.email_templates(account_id, updated_at DESC);

ALTER TABLE public.email_templates ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS email_templates_select ON public.email_templates;
CREATE POLICY email_templates_select ON public.email_templates FOR SELECT TO authenticated
  USING (public.is_account_member(account_id));
REVOKE INSERT, UPDATE, DELETE ON public.email_templates FROM anon, authenticated;

-- 2. Bulk emails can carry the designed HTML (body stays the plain-text version).
ALTER TABLE public.email_campaigns ADD COLUMN IF NOT EXISTS body_html TEXT
  CONSTRAINT email_campaigns_body_html_len CHECK (body_html IS NULL OR char_length(body_html) <= 500000);
ALTER TABLE public.email_campaigns ADD COLUMN IF NOT EXISTS template_id UUID REFERENCES public.email_templates(id) ON DELETE SET NULL;

-- 3. Public images for emails (mail apps load them without signing in). Uploads go through the API only.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('email-images', 'email-images', TRUE, 4194304, ARRAY['image/png', 'image/jpeg', 'image/gif', 'image/webp'])
ON CONFLICT (id) DO NOTHING;

-- 4. The new permission "Manage email templates" for the ready Admin and Team lead roles.
CREATE OR REPLACE FUNCTION public.seed_account_roles(p_account_id UUID) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO account_roles (account_id, name, description, base_role, permissions, system_key, position)
  VALUES
    (p_account_id, 'Admin', 'Everything, including settings and members.', 'admin',
      ARRAY['leads.view_all','leads.assign','leads.filter','leads.export','calls.view_all','calls.qa','phone.manage_others','tasks.view_team','email.bulk','leaderboard.view','app_users.view','email_templates.manage'], 'admin', 0),
    (p_account_id, 'Team lead', 'Sees every lead, assigns and pulls back leads, reviews calls.', 'agent',
      ARRAY['leads.view_all','leads.assign','leads.filter','leads.export','calls.view_all','calls.qa','phone.manage_others','tasks.view_team','email.bulk','leaderboard.view','app_users.view','email_templates.manage'], 'team_lead', 1),
    (p_account_id, 'Agent', 'Works only their own leads, calls and tasks.', 'agent',
      ARRAY['leaderboard.view'], 'agent', 2),
    (p_account_id, 'Viewer', 'Read-only.', 'viewer',
      ARRAY['leads.view_all','calls.view_all'], 'viewer', 3)
  ON CONFLICT DO NOTHING;
END;
$$;
ALTER FUNCTION public.seed_account_roles(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.seed_account_roles(UUID) FROM PUBLIC, anon, authenticated;

UPDATE public.account_roles
   SET permissions = array_append(permissions, 'email_templates.manage')
 WHERE system_key IN ('admin', 'team_lead')
   AND NOT ('email_templates.manage' = ANY (permissions));
