-- ============================================================
-- 081: Fix the booking page read policies from 080.
--
-- profiles.id is the profile row's own id; the person is
-- profiles.user_id. 080 joined on p.id, so members couldn't read
-- their workspace's booking pages through RLS. (The app reads them
-- with the service role, so nothing leaked; this only fixes access.)
-- ============================================================

DROP POLICY IF EXISTS booking_pages_select ON public.booking_pages;
CREATE POLICY booking_pages_select ON public.booking_pages FOR SELECT USING (
  EXISTS (SELECT 1 FROM public.profiles p
          WHERE p.user_id = booking_pages.user_id AND public.is_account_member(p.account_id))
);

DROP POLICY IF EXISTS meeting_types_select ON public.meeting_types;
CREATE POLICY meeting_types_select ON public.meeting_types FOR SELECT USING (
  EXISTS (SELECT 1 FROM public.booking_pages b JOIN public.profiles p ON p.user_id = b.user_id
          WHERE b.id = meeting_types.booking_page_id AND public.is_account_member(p.account_id))
);
