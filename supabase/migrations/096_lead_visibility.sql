-- CC2: role-based lead visibility.
--
-- Members with leads.view_all (owners, admins, and roles given it, like
-- team leads) read every lead; everyone else reads only leads assigned to
-- them. Lead history, app activity and the lead's calls follow the lead.
-- Calls not tied to a visible lead: calls.view_all, or your own.
-- Inbox and Contacts stay shared. The app reads through the service role
-- and applies the same rules in code (src/lib/leads/visibility.ts); these
-- policies cover direct reads with a member's own session.

CREATE OR REPLACE FUNCTION public.can_see_lead(p_lead_id UUID) RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM leads l
    WHERE l.id = p_lead_id
      AND public.is_account_member(l.account_id)
      AND (l.owner_id = auth.uid() OR public.has_permission(l.account_id, 'leads.view_all'))
  );
$$;
ALTER FUNCTION public.can_see_lead(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.can_see_lead(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_see_lead(UUID) TO authenticated, service_role;

DROP POLICY IF EXISTS leads_select ON public.leads;
CREATE POLICY leads_select ON public.leads FOR SELECT USING (
  public.is_account_member(account_id)
  AND (owner_id = auth.uid() OR public.has_permission(account_id, 'leads.view_all'))
);

DROP POLICY IF EXISTS lead_events_select ON public.lead_events;
CREATE POLICY lead_events_select ON public.lead_events FOR SELECT USING (
  public.is_account_member(account_id) AND public.can_see_lead(lead_id)
);

DROP POLICY IF EXISTS activity_events_select ON public.activity_events;
CREATE POLICY activity_events_select ON public.activity_events FOR SELECT USING (
  public.is_account_member(account_id) AND public.can_see_lead(lead_id)
);

DROP POLICY IF EXISTS lead_activity_select ON public.lead_activity;
CREATE POLICY lead_activity_select ON public.lead_activity FOR SELECT USING (
  public.is_account_member(account_id) AND public.can_see_lead(lead_id)
);

DROP POLICY IF EXISTS calls_select ON public.calls;
CREATE POLICY calls_select ON public.calls FOR SELECT USING (
  public.is_account_member(account_id)
  AND (
    user_id = auth.uid()
    OR public.has_permission(account_id, 'calls.view_all')
    OR (lead_id IS NOT NULL AND public.can_see_lead(lead_id))
  )
);
