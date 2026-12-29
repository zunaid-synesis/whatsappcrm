# Call-center CRM: plan

Written 2026-12-28 against `main` at 7881c0d. Fourteen sprints, CC1–CC14,
built in this order because later ones reuse earlier ones. Each sprint
ends green (tests, type check, lint, build) with its own commits and goes
live only after the owner says "Yes, go live".

What we build on (already live):
- Roles today are fixed: owner, admin, agent, viewer (`src/lib/auth/roles.ts`,
  `is_account_member` in SQL). About 86 server files check them.
- Leads page with stages, sources, owners, follow-ups, round-robin, the
  unassigned pool, a call queue and call stats.
- Calls: a softphone link or a phone-system (PBX) click-to-call webhook,
  an after-call card with outcomes (customizable), notes and follow-ups.
- One customer view (timeline of chats, calls, notes, meetings, emails).
- Email through SendGrid, push notifications, the AI daily meeting summary.

## Status (2026-12-29)
- CC1 roles and permissions: live.
- CC10 Mixpanel and data sources: live, with the phone/email/both update.
- CC2 lead visibility: live. CC14 leads dashboard: live.
- CC3 stage-change reasons: live (no bulk move
  exists yet; when one is added it must ask for the reason too).
- Softphone connection per person: live. CC4 tasks: live.
- CC5–CC8: live (migrations 100–102).
- CC9 lead distribution: live (no migration). Language match isn't used: leads and agents have no language yet.
- CC10 app activity on the call screen and in the AI briefing: live.
- CC11 My day and CC12 bulk email: live (migrations 103–104).
- CC13 leaderboard and the App users menu: live (migrations 105–106).
- App users fixes (side panel, last seen first, matching with leads by
  id/phone/email/name/your own rules) and Send buttons on the right:
  committed, waiting for go-live (107).
- CC15 email templates: built (migration 108), not live yet.

## Decisions (owner, 2026-12-28)
- Agents see only leads assigned to them; no unassigned pool for agents.
  Team leads hand out every lead.
- "Own leads only" covers leads, calls and tasks. Inbox and Contacts stay
  shared so anyone can answer an incoming chat.
- Phone system not chosen yet: CC7 builds a generic signed webhook; a
  specific system (3CX, Asterisk, Twilio) can be added later.
- Mixpanel: the admin picks the matching property in Settings.

## CC1 — Roles and permissions
- Settings → Roles: owner/admin create, rename and delete roles, and tick
  permissions for each. Three roles come ready: **Admin** (everything),
  **Team lead** (sees all leads, assigns and pulls back leads, QA, filters,
  bulk email), **Agent** (only their own leads, their tasks and calls).
- Members get a role on the Members page; the owner always keeps everything.
- Permissions (first set): view all leads, assign / pull back leads,
  use the filter menu, bulk email, listen to recordings and do QA, see the
  leaderboard, see team tasks, export, manage settings, manage members.
- Every server route checks the permission, not the role name; the screens
  hide what a person can't use. The current four roles keep working: each
  member is mapped to the matching ready-made role.

## CC2 — Each role sees its own leads
- Agents see only leads they own; team leads and admins see all. New
  unassigned leads go to team leads (or round-robin) to hand out.
- Enforced in the database (row rules), not only in the screens, so an
  agent can't read other leads even with a direct request.
- Applies to leads, lead history, calls, tasks and lead counts.

## CC3 — Reason for every stage change
- Settings → Leads: a reason list per stage (or one shared list),
  each reason on/off, and "reason required" on/off.
- Moving a lead (drawer, board drag, after-call card, bulk) asks for a
  reason; it is saved in the lead's history and shown in reports.

## CC4 — Tasks
- A Tasks menu: my tasks today, overdue, upcoming, done; team tasks for
  roles allowed to see them.
- A task has a type (dropdown: next follow-up call, schedule, demo
  booking, …, customizable in Settings), a description box, due time,
  priority, the lead or contact, and who it's for.
- Reminders by push when due. The current "follow-up" date becomes a
  follow-up task, so nothing is lost.

## CC5 — Agent call screen (call form)
- One screen per lead for calling: client details, a script panel
  (scripts written in Settings, per stage or campaign, with the client's
  name filled in), dial button, the full call log of this lead, the
  client's activity (chats, meetings, emails, app activity after CC10),
  stage change with reason, outcome and notes, follow-up and task.
- "Next lead" button to work through a list.

## CC6 — Calls menu, dialer and call activity
- A Calls menu with a keypad dialer for manual numbers.
- Tiles for each agent: calls attempted, connected, unreachable, with
  follow-up, follow-up due, … Admins choose the tiles and which outcomes
  count as connected or unreachable in Settings.
- A detailed call activity log: every call with time, length, outcome,
  note, agent, lead, and recording (after CC7), with filters.

- **Softphone per person** (owner, 2026-12-28): each agent has their own
  softphone API connection (key, extension or user id), because the phone
  system tracks calls per user. A person can set up their own in their
  profile, or an admin or team lead sets it up for them under Settings →
  Team. New permission in Roles: **Manage others' softphone settings**
  (`phone.manage_others`; owner and admin always have it). Keys are stored
  encrypted and never shown again after saving; agents see only whether
  theirs is connected. Calls and recordings from the phone system are tied
  to the agent whose connection they came from. Built (provider-neutral,
  migration 098, docs/softphone.md); a provider-specific adapter comes once
  the phone system is chosen.

## CC7 — Call recordings and QA
- The phone system tells the CRM when a call starts, is answered and
  ends, with its length and recording link (a signed webhook). The CRM
  stores the recording and ties it to the call.
- QA view for permitted roles: listen to calls, score them against a
  scorecard (criteria set in Settings), leave comments. Agents see their
  own scores.

## CC8 — Filter menu
- A separate Filters menu: build conditions with AND / OR on lead and
  contact fields, stage, source, owner, dates, call counts, last outcome,
  tasks due, tags, custom fields and app activity (after CC10).
- Save and share filters. From a result: open as a lead list, assign
  (CC9), email (CC12) or export.

## CC9 — Lead distribution
- For team leads (or any role allowed): bulk assign selected or filtered
  leads by hand (pick agents and numbers), evenly, or AI-based.
- AI-based: code scores each agent (open leads, follow-ups due, recent
  conversion, source or language match); AI suggests the split with a
  reason and the lead confirms. AI never assigns on its own.
- Pull back: take leads away from one or more agents, then reassign or
  redistribute in bulk. Agents get a push for new leads; all logged.

## CC10 — Mixpanel and other data sources
- Settings → Data sources → Mixpanel: project id, service account and
  region, and which Mixpanel property matches a lead (phone, email or
  user id).
- Admins build the activity fields: "App installed" (event happened,
  first time), "Meetings conducted" (count of an event), "First meeting
  time", "Last meeting time", etc.
- A sync job brings the values in; they show on the lead and call screen,
  in filters and in the AI overview.
- A generic signed webhook lets any other system push activity the same way.

## CC11 — AI morning overview for agents
- Every morning, each agent gets "My day": leads assigned today,
  follow-ups and tasks due, demos today, pending leads, and who to call
  first (ranked by code, written up by AI). A push notification to the
  installed app opens it.

## CC12 — Bulk email
- From a lead list or saved filter: write an email with placeholders,
  preview, send through SendGrid in batches.
- Unsubscribe link and a do-not-email list; per-person log on each
  lead; daily limit.

## CC13 — Leaderboard and incentives
- Agents ranked by sales (won leads / deal value), calls, connected calls
  and conversions, for today, this week and this month.
- Admins set targets and incentive rules shown on the board (for example
  "top seller of the month gets a bonus"); no payouts are made by the CRM.

## CC14 — Leads dashboard
- A view picker (dropdown) at the top of the current Dashboard:
  **Conversations** (today's dashboard) and **Leads**.
- The Leads view shows the same kind of cards, for leads: headline
  numbers (new leads, open leads, won, conversion rate, follow-ups due
  and overdue) with change against the previous period; leads over time;
  leads by stage (funnel) and by source; the team card per agent (leads
  owned, calls, connected, won); an attention row (unassigned leads,
  overdue follow-ups, leads with no contact in N days); recent lead
  activity.
- Same date ranges as the current dashboard. Agents see only their own
  leads (CC2); team leads and admins see everyone and can pick an agent.
- The choice of view is remembered per person.

## CC15 — Email templates (design view and HTML view)
- Email → **Templates**: a list of saved email templates (name, subject,
  last edited, who made it), with search, duplicate and delete. Admins and
  anyone with a new "Manage email templates" permission can edit; everyone
  who can send email can use them.
- Editor with two views of the same template, switchable at any time:
  - **Design view**: drag-and-drop blocks (heading, text, image, button,
    divider, spacer, columns, social links, footer), with settings per
    block (colours, font, size, alignment, padding, link) and a template
    width and background. Images are uploaded to storage and served over
    https.
  - **HTML view**: a code editor for the full HTML. Switching back to
    design turns known blocks back into blocks; anything else stays as one
    "custom HTML" block so nothing is lost.
- Live preview on desktop and phone widths, and **Send test** to your own
  address.
- Placeholders as today ({first_name|there}, lead fields, owner name) in
  subject and body, picked from a menu; the unsubscribe link is always
  added to bulk sends.
- Output is email-safe HTML (tables, inline styles) with a plain-text
  version made automatically. HTML is sanitised (no scripts, forms or
  event handlers).
- Use a template from the single email window, the bulk email dialog and
  automations; the chosen template can still be edited before sending.
- A few starter templates (welcome, follow-up, meeting reminder,
  newsletter).
- New table email_templates (account, name, subject, design JSON, html,
  text, created_by, timestamps) with RLS; migration needed.

