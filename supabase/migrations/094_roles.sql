-- CC1: roles and permissions.
--
--  account_roles: each workspace's roles. A role has an access level
--    (base_role: admin, agent or viewer — the existing account_role that
--    every older check and row rule still uses) plus a list of call-center
--    permissions. Owner is not a role row: the owner always has everything.
--  profiles.custom_role_id / account_invitations.custom_role_id: which role
--    a member (or an invited person) has.
--  Every workspace gets four ready roles: Admin, Team lead, Agent, Viewer.
--  A trigger keeps profiles.account_role and custom_role_id in step, so the
--    older RPCs (set_member_role, redeem_invitation, transfer ownership)
--    keep working unchanged.
--  has_permission(account, permission): for row rules in later sprints.

CREATE TABLE IF NOT EXISTS public.account_roles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 40),
  description TEXT CHECK (description IS NULL OR char_length(description) <= 200),
  base_role account_role_enum NOT NULL CHECK (base_role <> 'owner'),
  permissions TEXT[] NOT NULL DEFAULT '{}' CHECK (cardinality(permissions) <= 64),
  system_key TEXT CHECK (system_key IS NULL OR system_key IN ('admin', 'team_lead', 'agent', 'viewer')),
  position INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_account_roles_name ON public.account_roles(account_id, lower(btrim(name)));
CREATE UNIQUE INDEX IF NOT EXISTS idx_account_roles_system ON public.account_roles(account_id, system_key) WHERE system_key IS NOT NULL;

ALTER TABLE public.account_roles ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS account_roles_select ON public.account_roles;
CREATE POLICY account_roles_select ON public.account_roles FOR SELECT USING (public.is_account_member(account_id));
REVOKE ALL ON public.account_roles FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.account_roles FROM authenticated;
GRANT SELECT ON public.account_roles TO authenticated;
GRANT ALL ON public.account_roles TO service_role;

ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS custom_role_id UUID REFERENCES public.account_roles(id) ON DELETE SET NULL;
ALTER TABLE public.account_invitations ADD COLUMN IF NOT EXISTS custom_role_id UUID REFERENCES public.account_roles(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_profiles_custom_role ON public.profiles(custom_role_id) WHERE custom_role_id IS NOT NULL;

-- The four ready roles. Safe to run again: existing rows are left alone.
CREATE OR REPLACE FUNCTION public.seed_account_roles(p_account_id UUID) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO account_roles (account_id, name, description, base_role, permissions, system_key, position)
  VALUES
    (p_account_id, 'Admin', 'Everything, including settings and members.', 'admin',
      ARRAY['leads.view_all','leads.assign','leads.filter','leads.export','calls.view_all','calls.qa','tasks.view_team','email.bulk','leaderboard.view'], 'admin', 0),
    (p_account_id, 'Team lead', 'Sees every lead, assigns and pulls back leads, reviews calls.', 'agent',
      ARRAY['leads.view_all','leads.assign','leads.filter','leads.export','calls.view_all','calls.qa','tasks.view_team','email.bulk','leaderboard.view'], 'team_lead', 1),
    (p_account_id, 'Agent', 'Works only their own leads, calls and tasks.', 'agent',
      ARRAY['leaderboard.view'], 'agent', 2),
    (p_account_id, 'Viewer', 'Read-only.', 'viewer',
      ARRAY['leads.view_all','calls.view_all'], 'viewer', 3)
  ON CONFLICT DO NOTHING;
END;
$$;
ALTER FUNCTION public.seed_account_roles(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.seed_account_roles(UUID) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.seed_account_roles_on_insert() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM seed_account_roles(NEW.id);
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.seed_account_roles_on_insert() OWNER TO postgres;
DROP TRIGGER IF EXISTS seed_account_roles ON public.accounts;
CREATE TRIGGER seed_account_roles AFTER INSERT ON public.accounts
  FOR EACH ROW EXECUTE FUNCTION public.seed_account_roles_on_insert();

DO $$
DECLARE a RECORD;
BEGIN
  FOR a IN SELECT id FROM public.accounts LOOP
    PERFORM public.seed_account_roles(a.id);
  END LOOP;
END $$;

-- Keep account_role and custom_role_id in step. The owner has no role row;
-- a role whose access level no longer matches falls back to the ready role
-- for that level.
CREATE OR REPLACE FUNCTION public.sync_profile_custom_role() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.account_id IS NULL OR NEW.account_role IS NULL OR NEW.account_role = 'owner' THEN
    NEW.custom_role_id := NULL;
    RETURN NEW;
  END IF;
  IF NEW.custom_role_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM account_roles r
    WHERE r.id = NEW.custom_role_id AND r.account_id = NEW.account_id AND r.base_role = NEW.account_role
  ) THEN
    RETURN NEW;
  END IF;
  SELECT r.id INTO NEW.custom_role_id FROM account_roles r
  WHERE r.account_id = NEW.account_id AND r.system_key = NEW.account_role::text;
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.sync_profile_custom_role() OWNER TO postgres;
DROP TRIGGER IF EXISTS sync_profile_custom_role ON public.profiles;
CREATE TRIGGER sync_profile_custom_role
  BEFORE INSERT OR UPDATE OF account_id, account_role, custom_role_id ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_profile_custom_role();

-- Backfill every member (the trigger fills custom_role_id).
UPDATE public.profiles SET custom_role_id = NULL WHERE account_id IS NOT NULL;

-- Members can't change their own role column directly either.
CREATE OR REPLACE FUNCTION public.enforce_profile_privilege_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_user <> 'authenticated' THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    RAISE EXCEPTION
      'profiles are created by the signup trigger; they cannot be inserted directly'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF NEW.account_role IS DISTINCT FROM OLD.account_role
     OR NEW.account_id IS DISTINCT FROM OLD.account_id
     OR NEW.custom_role_id IS DISTINCT FROM OLD.custom_role_id
  THEN
    RAISE EXCEPTION
      'account_role, custom_role_id and account_id cannot be changed directly; use the account member/invitation RPCs'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.enforce_profile_privilege_columns() OWNER TO postgres;

-- Give a member a role. Same rules as set_member_role.
CREATE OR REPLACE FUNCTION public.set_member_custom_role(
  p_user_id UUID,
  p_role_id UUID
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_account_id UUID;
  v_caller_role account_role_enum;
  v_target_account_id UUID;
  v_target_role account_role_enum;
  v_base account_role_enum;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  PERFORM 1 FROM profiles WHERE user_id IN (auth.uid(), p_user_id) ORDER BY user_id FOR UPDATE;

  SELECT account_id, account_role INTO v_caller_account_id, v_caller_role
  FROM profiles WHERE user_id = auth.uid();
  IF v_caller_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no account' USING ERRCODE = '42501';
  END IF;
  IF v_caller_role NOT IN ('owner', 'admin') THEN
    RAISE EXCEPTION 'This action requires the admin role or higher' USING ERRCODE = '42501';
  END IF;
  IF p_user_id = auth.uid() THEN
    RAISE EXCEPTION 'Cannot change your own role' USING ERRCODE = '22023';
  END IF;

  SELECT account_id, account_role INTO v_target_account_id, v_target_role
  FROM profiles WHERE user_id = p_user_id;
  IF v_target_account_id IS NULL THEN
    RAISE EXCEPTION 'Target user not found' USING ERRCODE = '22023';
  END IF;
  IF v_target_account_id <> v_caller_account_id THEN
    RAISE EXCEPTION 'Target user is not a member of your account' USING ERRCODE = '42501';
  END IF;
  IF v_target_role = 'owner' THEN
    RAISE EXCEPTION 'Use transfer_account_ownership to demote an owner' USING ERRCODE = '22023';
  END IF;

  SELECT base_role INTO v_base FROM account_roles WHERE id = p_role_id AND account_id = v_caller_account_id;
  IF v_base IS NULL THEN
    RAISE EXCEPTION 'Role not found' USING ERRCODE = '22023';
  END IF;

  UPDATE profiles SET account_role = v_base, custom_role_id = p_role_id WHERE user_id = p_user_id;
END;
$$;
ALTER FUNCTION public.set_member_custom_role(UUID, UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.set_member_custom_role(UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_member_custom_role(UUID, UUID) TO authenticated;

-- True when the signed-in user has a permission in the account. Owners and
-- admin-level roles have every permission.
CREATE OR REPLACE FUNCTION public.has_permission(p_account_id UUID, p_permission TEXT) RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM profiles p
    LEFT JOIN account_roles r ON r.id = p.custom_role_id
    WHERE p.user_id = auth.uid()
      AND p.account_id = p_account_id
      AND (p.account_role IN ('owner', 'admin') OR p_permission = ANY (r.permissions))
  );
$$;
ALTER FUNCTION public.has_permission(UUID, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.has_permission(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_permission(UUID, TEXT) TO authenticated, service_role;
