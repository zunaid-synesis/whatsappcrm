-- CC4: tasks.
--
--  task_types: the type dropdown (Follow-up call, Schedule meeting, Demo
--    booking, …), editable in Settings → Tasks. system_key 'follow_up' is the
--    type used for a lead's follow-up and can't be deleted.
--  tasks: a type, a description, a due time, a priority, the lead or contact
--    it is about, and who it is for. status open → done (or cancelled).
--    notified_at: the due reminder was sent for the current due time.
--    source 'follow_up': the lead's follow-up. leads.follow_up_at mirrors the
--    earliest open follow-up task, so every screen that shows follow-ups
--    keeps working.
--  Visibility: your own tasks (for you or made by you), or every task with
--    tasks.view_team.
--  The existing follow-up dates become follow-up tasks.

CREATE TABLE IF NOT EXISTS public.task_types (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id  UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  name        TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 60),
  color       TEXT NOT NULL DEFAULT '#3b82f6' CHECK (color ~ '^#[0-9a-fA-F]{6}$'),
  system_key  TEXT CHECK (system_key IS NULL OR system_key IN ('follow_up')),
  enabled     BOOLEAN NOT NULL DEFAULT true,
  position    INTEGER NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (account_id, system_key)
);
CREATE INDEX IF NOT EXISTS idx_task_types_account ON public.task_types(account_id, position);

CREATE TABLE IF NOT EXISTS public.tasks (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id   UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  type_id      UUID REFERENCES public.task_types(id) ON DELETE SET NULL,
  description  TEXT CHECK (description IS NULL OR char_length(description) <= 2000),
  due_at       TIMESTAMPTZ,
  priority     TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  lead_id      UUID REFERENCES public.leads(id) ON DELETE CASCADE,
  contact_id   UUID REFERENCES public.contacts(id) ON DELETE SET NULL,
  assignee_id  UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_by   UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  status       TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done', 'cancelled')),
  done_at      TIMESTAMPTZ,
  done_by      UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  source       TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'follow_up')),
  notified_at  TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_tasks_assignee_due ON public.tasks(account_id, assignee_id, status, due_at);
CREATE INDEX IF NOT EXISTS idx_tasks_lead ON public.tasks(lead_id, status) WHERE lead_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_tasks_contact ON public.tasks(contact_id) WHERE contact_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_tasks_due_reminder ON public.tasks(due_at) WHERE status = 'open' AND notified_at IS NULL;

-- Ready-made types for every workspace.
CREATE OR REPLACE FUNCTION public.seed_task_types(p_account_id UUID) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM task_types WHERE account_id = p_account_id) THEN RETURN; END IF;
  INSERT INTO task_types (account_id, name, color, system_key, position) VALUES
    (p_account_id, 'Follow-up call', '#3b82f6', 'follow_up', 0),
    (p_account_id, 'Schedule meeting', '#8b5cf6', NULL, 1),
    (p_account_id, 'Demo booking', '#f97316', NULL, 2),
    (p_account_id, 'Send quote', '#22c55e', NULL, 3),
    (p_account_id, 'Other', '#6b7280', NULL, 4);
END;
$$;
ALTER FUNCTION public.seed_task_types(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.seed_task_types(UUID) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.seed_task_types_on_insert() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM seed_task_types(NEW.id);
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.seed_task_types_on_insert() OWNER TO postgres;
DROP TRIGGER IF EXISTS seed_task_types ON public.accounts;
CREATE TRIGGER seed_task_types AFTER INSERT ON public.accounts FOR EACH ROW EXECUTE FUNCTION public.seed_task_types_on_insert();

SELECT public.seed_task_types(id) FROM public.accounts;

-- Existing follow-up dates become follow-up tasks for the lead's owner.
INSERT INTO public.tasks (account_id, type_id, due_at, lead_id, contact_id, assignee_id, source, notified_at, created_at)
SELECT l.account_id, t.id, l.follow_up_at, l.id, l.contact_id, l.owner_id, 'follow_up', l.follow_up_notified_at, now()
  FROM public.leads l
  JOIN public.task_types t ON t.account_id = l.account_id AND t.system_key = 'follow_up'
 WHERE l.follow_up_at IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM public.tasks x WHERE x.lead_id = l.id AND x.source = 'follow_up' AND x.status = 'open');

ALTER TABLE public.task_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tasks ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS task_types_select ON public.task_types;
CREATE POLICY task_types_select ON public.task_types FOR SELECT USING (public.is_account_member(account_id));
DROP POLICY IF EXISTS tasks_select ON public.tasks;
CREATE POLICY tasks_select ON public.tasks FOR SELECT USING (
  public.is_account_member(account_id)
  AND (assignee_id = auth.uid() OR created_by = auth.uid() OR public.has_permission(account_id, 'tasks.view_team'))
);
REVOKE ALL ON public.task_types, public.tasks FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.task_types, public.tasks FROM authenticated;
GRANT SELECT ON public.task_types, public.tasks TO authenticated;
GRANT ALL ON public.task_types, public.tasks TO service_role;

-- Due reminders.
ALTER TABLE public.notifications ADD COLUMN IF NOT EXISTS task_id UUID REFERENCES public.tasks(id) ON DELETE CASCADE;
ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_type_check
  CHECK (type IN ('conversation_assigned', 'meeting_booked', 'meeting_rescheduled', 'meeting_cancelled', 'lead_new', 'lead_follow_up', 'meeting_requested', 'task_due', 'task_assigned'));
