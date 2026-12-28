-- Client demo requests.
--
--  booking_pages.require_approval: a booking from the public page is a
--    request until the host (or an admin) accepts it. On by default.
--  meetings.status: 'requested' (waiting for an answer) and 'declined'.
--  meetings.accepted_at: when the request was accepted; reminders count
--    from it, so a late accept never sends a reminder that is already due.
--  The no-double-booking rule covers 'requested' too: a waiting request
--    holds its slot. Calendly and calendar imports stay outside it (083).
--  notifications: 'meeting_requested'.
--  flow_nodes.node_type: 'send_booking' (the "Book a demo" button step).

ALTER TABLE public.booking_pages ADD COLUMN IF NOT EXISTS require_approval BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE public.meetings ADD COLUMN IF NOT EXISTS accepted_at TIMESTAMPTZ;

ALTER TABLE public.meetings DROP CONSTRAINT IF EXISTS meetings_status_check;
ALTER TABLE public.meetings ADD CONSTRAINT meetings_status_check
  CHECK (status IN ('scheduled', 'requested', 'declined', 'cancelled', 'completed', 'no_show'));

ALTER TABLE public.meetings DROP CONSTRAINT IF EXISTS meetings_no_double_booking;
ALTER TABLE public.meetings ADD CONSTRAINT meetings_no_double_booking
  EXCLUDE USING gist (host_user_id WITH =, tstzrange(starts_at, ends_at, '[)') WITH &&)
  WHERE (status IN ('scheduled', 'requested') AND source IN ('booking_page', 'manual'));

-- Waiting requests, for the Calendar page's list.
CREATE INDEX IF NOT EXISTS meetings_requested_idx ON public.meetings (account_id, starts_at) WHERE status = 'requested';

GRANT SELECT (accepted_at) ON public.meetings TO authenticated;

ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_type_check
  CHECK (type IN ('conversation_assigned', 'meeting_booked', 'meeting_rescheduled', 'meeting_cancelled', 'lead_new', 'lead_follow_up', 'meeting_requested'));

ALTER TABLE public.flow_nodes DROP CONSTRAINT IF EXISTS flow_nodes_node_type_check;
ALTER TABLE public.flow_nodes ADD CONSTRAINT flow_nodes_node_type_check
  CHECK (node_type IN (
    'start',
    'send_buttons',
    'send_list',
    'send_message',
    'send_media',
    'send_booking',
    'collect_input',
    'condition',
    'set_tag',
    'handoff',
    'http_fetch',
    'end'
  ));
