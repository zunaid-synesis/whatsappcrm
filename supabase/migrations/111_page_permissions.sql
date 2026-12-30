-- ============================================================
-- 111: page permissions. One permission per menu page, so a role decides which
-- pages its members see. Every role that exists keeps every page it has today
-- (nothing disappears until an admin unticks it). New accounts get the same.
-- ============================================================

CREATE OR REPLACE FUNCTION public.seed_account_roles(p_account_id UUID) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  pages TEXT[] := ARRAY['page.dashboard','page.my_day','page.inbox','page.leads','page.tasks','page.calls','page.email',
    'page.duplicates','page.calendar','page.contacts','page.pipelines','page.broadcasts','page.automations','page.flows','page.agents'];
BEGIN
  INSERT INTO account_roles (account_id, name, description, base_role, permissions, system_key, position)
  VALUES
    (p_account_id, 'Admin', 'Everything, including settings and members.', 'admin',
      pages || ARRAY['leads.view_all','leads.assign','leads.filter','leads.export','calls.view_all','calls.qa','phone.manage_others','tasks.view_team','email.bulk','leaderboard.view','app_users.view','email_templates.manage'], 'admin', 0),
    (p_account_id, 'Team lead', 'Sees every lead, assigns and pulls back leads, reviews calls.', 'agent',
      pages || ARRAY['leads.view_all','leads.assign','leads.filter','leads.export','calls.view_all','calls.qa','phone.manage_others','tasks.view_team','email.bulk','leaderboard.view','app_users.view','email_templates.manage'], 'team_lead', 1),
    (p_account_id, 'Agent', 'Works only their own leads, calls and tasks.', 'agent',
      pages || ARRAY['leaderboard.view'], 'agent', 2),
    (p_account_id, 'Viewer', 'Read-only.', 'viewer',
      pages || ARRAY['leads.view_all','calls.view_all'], 'viewer', 3)
  ON CONFLICT DO NOTHING;
END;
$$;
ALTER FUNCTION public.seed_account_roles(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.seed_account_roles(UUID) FROM PUBLIC, anon, authenticated;

UPDATE public.account_roles r
   SET permissions = ARRAY(
         SELECT DISTINCT unnest(r.permissions || ARRAY['page.dashboard','page.my_day','page.inbox','page.leads','page.tasks',
           'page.calls','page.email','page.duplicates','page.calendar','page.contacts','page.pipelines','page.broadcasts',
           'page.automations','page.flows','page.agents'])
         ORDER BY 1),
       updated_at = NOW();
