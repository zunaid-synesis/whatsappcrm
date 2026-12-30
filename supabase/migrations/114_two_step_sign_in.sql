-- ============================================================
-- 114: Two-step sign-in (authenticator app codes and passkeys)
--
-- Supabase Auth stores each person's second factors (TOTP, WebAuthn)
-- in auth.mfa_factors and marks a session that passed one as
-- aal2 in its JWT. This migration makes the data rules respect it:
--
--   * Anyone with a verified second factor must be signed in at aal2
--     to read or change account data. A password-only session (aal1)
--     sees nothing until the second step is done.
--   * An account can require two-step sign-in for everyone
--     (accounts.require_mfa). Members without a second factor then see
--     nothing until they add one.
--
-- Both checks live in is_account_member() and has_permission(), which
-- nearly every policy calls. The service role (server jobs, webhooks)
-- has no auth.uid() and is not affected.
-- ============================================================

ALTER TABLE accounts ADD COLUMN IF NOT EXISTS require_mfa BOOLEAN NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION public.mfa_satisfied(p_account_id UUID) RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, auth AS $$
  SELECT auth.uid() IS NULL
      OR coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
      OR (
        NOT EXISTS (SELECT 1 FROM auth.mfa_factors f WHERE f.user_id = auth.uid() AND f.status = 'verified')
        AND NOT coalesce((SELECT a.require_mfa FROM public.accounts a WHERE a.id = p_account_id), false)
      );
$$;
ALTER FUNCTION public.mfa_satisfied(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.mfa_satisfied(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mfa_satisfied(UUID) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION is_account_member(
  target_account_id UUID,
  min_role account_role_enum DEFAULT 'viewer'
) RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM profiles p
    WHERE p.user_id = auth.uid()
      AND p.account_id = target_account_id
      AND CASE p.account_role
            WHEN 'owner'  THEN 4
            WHEN 'admin'  THEN 3
            WHEN 'agent'  THEN 2
            WHEN 'viewer' THEN 1
          END
        >=
          CASE min_role
            WHEN 'owner'  THEN 4
            WHEN 'admin'  THEN 3
            WHEN 'agent'  THEN 2
            WHEN 'viewer' THEN 1
          END
  ) AND public.mfa_satisfied(target_account_id);
$$;
ALTER FUNCTION is_account_member(UUID, account_role_enum) OWNER TO postgres;
GRANT EXECUTE ON FUNCTION is_account_member(UUID, account_role_enum) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.has_permission(p_account_id UUID, p_permission TEXT) RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM profiles p
    LEFT JOIN account_roles r ON r.id = p.custom_role_id
    WHERE p.user_id = auth.uid()
      AND p.account_id = p_account_id
      AND (p.account_role IN ('owner', 'admin') OR p_permission = ANY (r.permissions))
  ) AND public.mfa_satisfied(p_account_id);
$$;
ALTER FUNCTION public.has_permission(UUID, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.has_permission(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_permission(UUID, TEXT) TO authenticated, service_role;
