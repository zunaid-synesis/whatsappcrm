# Sprint plan: branding, installable app, softphone, security, push, calendar

Started 2026-12-24. Each sprint ends green (tests, typecheck, lint, build)
and with one commit. Going live (Supabase migration, GitHub push, Vercel
deploy) happens only after the owner approves it.

| Sprint | Theme | Status |
| --- | --- | --- |
| 1 | Custom branding | Live |
| 2 | Installable app + mobile optimization | Live |
| 3 | Softphone click-to-call | Live |
| 4 | Security review (runs in parallel, read-only) | Done: report in docs/security-review.md (local only) |
| 5 | Push notifications (PC + mobile) | Live |
| 6–9 | Calendar and demo booking | Live |
| 10–13 | Leads page, lead sources, calling, one customer view | Live |
| — | Auto-leads from chats + round-robin, pick leads to call | Live |
| — | Email through SendGrid | Live |
| 14 | Client demo self-booking (requests, accept/decline, Book a demo step) | Live |
| 15 | Duplicate detection and merging | Built on branch feature/duplicate-merge; not live |

---

## Sprint 1: Custom branding

Goal: a workspace admin restyles the product from **Settings → Branding**,
without a redeploy.

### Scope

- **Settings → Branding** (admins only; everyone sees the result):
  - Product name (replaces "Convay WhatsApp CRM" everywhere in the UI,
    browser tab and emails rendered by the app).
  - Logo upload (PNG, JPG, SVG, WebP; up to 1 MB), with a live preview
    and "remove logo".
  - Brand color (hex picker + presets): buttons, links, highlights.
    Hover and soft tints are derived from it; text on the color is
    picked automatically for contrast.
  - System color:
    - Default appearance for the workspace: light, dark, or match the
      device. An agent's own choice on their device still wins.
    - Sidebar and top bar color (optional), with readable text derived.
  - Font: Inter (default), Roboto, Open Sans, Lato, Poppins, Nunito,
    and Hind Siliguri (Bangla-friendly).
  - Font size: Small, Default, Large, Extra large (scales the whole UI).
  - "Reset to default" and a live preview card.
- **Storage:** new table `account_branding` (one row per workspace).
  Members can read their own workspace's row; writes go through an
  admin-only API. Logos go to a new public `branding` bucket under random
  names (`logos/<uuid>`), so a logo URL never reveals the workspace.
- **Applying it:** the server reads the signed-in user's branding and
  renders the name, logo, colors and font into the first HTML response,
  so the page never flashes the old look.
- **Sign-in pages** (login, signup, password reset) have no workspace
  yet. They show the branding of the workspace named in the
  `BRAND_ACCOUNT_ID` setting, falling back to `NEXT_PUBLIC_APP_NAME` /
  `NEXT_PUBLIC_APP_LOGO`.

### Acceptance checks

- Changing each setting updates the UI after save, with no redeploy.
- A non-admin can't change branding (API returns 403).
- Bad input is refused: invalid hex, oversized or non-image logo,
  unknown font.
- The light/dark default applies only when the agent hasn't picked one.
- Unit tests for color derivation, validation and the API guard.

---

## Sprint 2: Installable app + mobile optimization

Goal: install on Windows/macOS (Chrome, Edge), Android (Chrome) and iOS
(Safari → Add to Home Screen), and comfortable use on a phone.

### Scope

- **Web app manifest** (`app/manifest.ts`): name, short name, colors and
  icons from the branding, `display: standalone`, start URL `/inbox`.
- **Icons** generated from the branded logo at 192, 512 and maskable
  512, plus the Apple touch icon (180).
- **Service worker** (small, hand-written): caches the app shell and an
  offline page; never caches API responses or chat data.
- **Install prompt:** an "Install app" button in the sidebar menu on
  Chrome/Edge/Android, and "Share → Add to Home Screen" steps on iOS.
- **iOS polish:** status bar style, safe-area padding (notch, home bar),
  no zoom-on-focus in inputs (16px minimum), standalone detection.
- **Mobile pass** over every main screen at 375px wide: inbox, contacts,
  pipelines, broadcasts, automations, flows (read-only notice on very
  small screens if the canvas can't fit), settings, dashboard. Fix
  overflowing tables (card layout on phones), tap targets (44px),
  bottom-sheet dialogs, and the composer above the on-screen keyboard.

### Acceptance checks

- Chrome's installability check passes (manifest + icons + service
  worker); the app opens standalone on desktop and Android.
- iOS: Add to Home Screen shows the branded icon and name, and opens
  full-screen.
- No horizontal scrolling on any main screen at 375px.

---

## Sprint 3: Softphone click-to-call

Goal: agents call a contact from the CRM on a PC through their softphone;
on a phone they copy the number or open the phone dialer.

### Scope

- **Settings → Calling** (admin):
  - Enable calling.
  - Softphone: System default (`tel:`), SIP (`sip:`), Callto (`callto:`),
    Microsoft Teams, Zoom Phone, RingCentral, 3CX, MicroSIP / Zoiper
    (via `sip:` or `tel:`), or a custom URL template such as
    `myphone://dial?number={number}`.
  - Number format: international with `+`, digits only, or with an
    outside-line prefix (for example `9`).
  - **Integration (server-side click-to-call):** a URL the CRM calls
    (POST, signed with HMAC-SHA256) with the number, contact and agent,
    for PBX / CTI systems that place the call themselves (Asterisk,
    FreePBX, 3CX call control, Twilio and similar). The URL is
    SSRF-checked like webhooks, and the secret is stored encrypted.
- **Your extension** (each agent, under Settings → Calling) for the
  integration payload.
- **Call buttons:** in the inbox thread header, the contact panel and
  the contact page.
  - PC: opens the softphone (or triggers the integration).
  - Phone or tablet: a menu with "Copy number" and "Call with phone".
- **Call log:** each click adds a note on the contact ("Called by Ann at
  14:02 via Zoiper") so the team sees who called.
- Messenger-only contacts have no phone number: no call button.

### Acceptance checks

- Each preset produces the right link for a sample number (unit tests).
- The integration request is signed, refuses private/internal URLs, and
  surfaces the PBX's error to the agent.
- Mobile shows copy + dial, never the softphone link.

---

## Sprint 4: Security review

Goal: a written list of what to fix, by severity, with evidence and the
fix for each. Nothing is changed without the owner's go-ahead.

### Scope

- API routes: authentication, role checks, account isolation (one
  workspace reading or changing another's data).
- Database: RLS on every table, `SECURITY DEFINER` functions, grants,
  storage bucket policies.
- Webhooks (WhatsApp, Messenger, public API, outbound): signatures,
  replay, SSRF, body limits.
- Secrets: encryption at rest, what reaches the browser, logs.
- Client side: XSS (message rendering, markdown, links), CSP and
  security headers, open redirects.
- Auth flows: invites, password reset, sessions, API keys.
- Dependencies: `npm audit`.
- Operational: exposed keys in git history, Vercel env, Supabase settings.

### Deliverable

`docs/security-review.md`, kept out of git (the repo is public and an
open list of unfixed issues would help an attacker). Fixes are then
scheduled as their own sprint.

## Sprint 5: Push notifications (PC + mobile)

**Goal:** when a customer sends a new WhatsApp or Messenger message, the
people on that workspace get a push notification on their PC or phone,
even when the CRM tab is closed. Tapping it opens that conversation.

Builds on Sprint 2 (service worker + installable app). Today's
"browser notifications" only fire while a CRM tab is open; this replaces
that with real Web Push.

### Where it works
| Platform | Works? | Notes |
|---|---|---|
| Windows / macOS / Linux: Chrome, Edge, Firefox | Yes | Browser or installed app; browser must be running (Edge/Chrome can run in the background). |
| Android: Chrome, Edge, Samsung Internet | Yes | Browser or installed app. |
| iPhone / iPad | Yes, iOS 16.4+ | **Only after "Add to Home Screen"**, opened from that icon. Not in a Safari tab. The settings page explains this and links to the install steps. |
| macOS Safari 16+ | Yes | |

### Build
1. **Keys:** generate a VAPID key pair; `VAPID_PUBLIC_KEY`,
   `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (mailto:) in Vercel env. Never in git.
2. **Migration 079 `push_subscriptions`:** `id`, `account_id`, `user_id`,
   `endpoint` (unique), `p256dh`, `auth` (encrypted with the existing
   AES-GCM helper), `user_agent`, `created_at`, `last_used_at`,
   `failure_count`. RLS: a user sees and deletes only their own rows;
   writes through the API. Listed in the redeem_invitation test.
3. **Per-person preferences** (on the profile): on/off, which channels
   (WhatsApp, Messenger), "only conversations assigned to me or
   unassigned" vs "every new message", and quiet hours (optional).
4. **API:** `POST /api/push/subscribe` (save/refresh this device),
   `DELETE /api/push/subscribe` (this device), `POST /api/push/test`
   (send a test to my devices). Rate-limited; endpoint host must be a
   known push service (FCM, Mozilla, Apple, Windows) — no SSRF.
5. **Sender** `src/lib/push/send.ts` using `web-push`: called from the
   WhatsApp and Messenger inbound handlers after a customer message is
   stored (not for our own outbound/echo messages). Runs after the
   webhook has answered Meta (`after()`), so webhooks stay fast.
   - Who gets it: workspace members whose preferences match; the
     assigned agent first if the conversation is assigned.
   - Payload: contact name, channel, a short preview (first 80 chars;
     "📷 Photo" etc. for media), conversation URL. A per-person setting
     can hide the preview for privacy on lock screens.
   - Grouping: `tag` = conversation id, so a burst of messages from one
     customer replaces one notification instead of stacking ten.
   - Skip sending while the AI agent is handling the conversation
     (setting: "notify me even when the AI replies", default off).
   - Clean-up: 404/410 from the push service deletes that subscription;
     other failures bump `failure_count` and drop it after 5.
6. **Service worker:** `push` handler shows the notification with the
   branding icon/badge; `notificationclick` focuses an open CRM window
   and navigates to the conversation, or opens one. Bumps the SW
   version so devices pick it up.
7. **UI:** Settings → Your profile → Notifications: "Turn on for this
   device", test button, list of my devices (remove any), the
   preferences above, and the iPhone "add to Home Screen first" note.
   A one-time banner in the inbox offers to turn it on.
   App-icon badge with the unread count where supported (Badging API).
8. **Tests:** recipient selection, payload/preview trimming, dead
   subscription clean-up, subscribe API guard and endpoint allow-list.

### As built
- Migration `079_push_notifications.sql`: `push_subscriptions` keyed by person
  (not workspace; recipients come from `profiles.account_id` at send time),
  keys encrypted, endpoint and keys never granted to the browser;
  `profiles.push_prefs` (JSON, validated by `parsePushPrefs`).
- Env: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (server only;
  the page fetches the public key from `GET /api/push/subscribe`).
- API: `/api/push/subscribe` (GET key, POST, DELETE), `/api/push/devices`
  (GET, DELETE ?id=), `/api/push/prefs` (GET, PUT), `/api/push/test` (POST).
- Sender `src/lib/push/send.ts`, called right after the message is stored and
  before flows/automations/AI, so the push isn't held up by the AI reply.
- Default is to notify even while the AI replies (the AI is always on here);
  "Stay quiet while the AI agent is replying" is a per-person opt-in.
- Notification text is English for now (the server doesn't know each
  person's language).
- Settings → Notifications (new section; the old in-tab card moved there).

### Done when
- A message from a test customer pops a notification within a few
  seconds on Windows Chrome/Edge, Android, and an installed iPhone app,
  with the tab closed; tapping it opens the right conversation.
- Turning it off on one device stops pushes there only.
- No push for our own replies, AI replies or other workspaces.

---

# Calendar and demo booking (Sprints 6 to 9)

Requested 2026-12-24. A **Calendar** item in the sidebar; every team
member can switch on a public booking page where customers pick a time
for a demo inside the hours that member allows. Bookings sync with
Google, Outlook, Calendly and any other calendar (Windows / Mac
included), notify the team, and an AI summary tells each person what
today looks like.

Decisions (owner, 2026-12-24):
- **Every member** can have a booking page (e.g. `/book/zunaid/demo`).
- **Confirmations go out through the chat channels** (WhatsApp /
  Messenger) and, when a Google or Outlook calendar is connected, as a
  calendar invite email sent by that calendar. No separate email
  service. Agents can send the booking link from the chat composer.
- **Meeting link:** Google Meet / Teams created automatically when that
  calendar is connected, otherwise the member's own fixed link
  (Convay, Zoom, ...).

| Sprint | Theme | Status |
| --- | --- | --- |
| 6 | Calendar page + booking pages | Live |
| 7 | Booking from chat, confirmations, reminders, notifications | Live |
| 8 | Calendar sync: ICS feed (Windows/Mac), Google, Outlook, Calendly, any iCal | Live |
| 9 | AI daily summary | Live |

## Sprint 6: Calendar page + booking pages

**Goal:** members see their meetings in the CRM and customers can book a
demo on a public page within the member's available hours.

1. **Migration 080:**
   - `booking_pages`: per member: `slug` (unique, url-safe), `title`,
     `enabled`, `timezone`, `weekly_hours` (JSON: day → time ranges),
     `date_overrides` (days off / extra hours), `fixed_meeting_url`,
     `welcome_text`.
   - `meeting_types`: per booking page: name ("Product demo"), slug,
     duration (15–240 min), buffer before/after, minimum notice,
     how many days ahead, questions to ask (name, email, phone,
     company, notes), `enabled`.
   - `meetings`: `account_id`, `host_user_id`, `meeting_type_id`,
     `contact_id` (matched or created by phone/email), `conversation_id`,
     `title`, `starts_at`, `ends_at`, `status`
     (scheduled/cancelled/completed/no_show), `meeting_url`,
     `guest_name/email/phone`, `answers` (JSON), `source`
     (booking_page/manual/google/outlook/calendly/ics), `external_ids`,
     `manage_token_hash` (guest's cancel/reschedule link).
   - An exclusion constraint so one host can never be double-booked.
   - RLS: members see their workspace's meetings; writes through the API.
2. **Slot engine** (`src/lib/calendar/slots.ts`, pure + tested): weekly
   hours in the host's time zone, overrides, notice, horizon, buffers,
   existing meetings (and later external busy times) → free slots, shown
   in the guest's own time zone. DST-safe.
3. **Public booking page** `/book/[member]/[type]`: no login. Month
   calendar → day → time slots → short form → confirmed page with
   "Add to calendar" (.ics download, Google/Outlook links), cancel and
   reschedule links. Uses the workspace branding. Rate-limited, a
   honeypot field, re-checks the slot at submit.
4. **Calendar page** (sidebar → Calendar): month / week / day / list
   views, my meetings or the whole team (filter), meeting detail
   drawer (contact link, open chat, join link, cancel, mark done /
   no-show, notes), "New meeting" for manual entries.
5. **Settings → Booking page** (each member): on/off, link + copy,
   weekly hours editor, days off, time zone, fixed meeting link,
   meeting types editor.
6. Contact page and chat sidebar show the contact's upcoming meetings.

## Sprint 7: Booking from chat, confirmations, reminders, notifications

1. **"Send booking link"** button in the chat composer (WhatsApp and
   Messenger): picks one of my meeting types and sends a personal link.
   The link carries a signed token, so the booking attaches to that
   contact and conversation and the form comes pre-filled.
2. **Confirmation in the chat:** after booking, the customer gets a
   WhatsApp / Messenger message with date, time (their time zone), the
   meeting link and the manage link. WhatsApp outside the 24-hour window
   uses an approved template (setting to choose it); otherwise skipped
   and shown as a note in the chat.
3. **Reminders:** 24 h and 1 h before (configurable) to the customer in
   the chat, and to the host by push. Sent by the existing cron.
4. **Team notifications:** push (Sprint 5) + in-app notification for
   new, rescheduled and cancelled bookings; per-person setting.
5. The booking also appears in the conversation as a system note.

### Sprint 7 as built

- **Send booking link:** calendar button in the chat composer (WhatsApp and
  Messenger) lists my meeting types; picking one puts a personal link in
  the message box. The link carries a signed token (contact + chat, 30
  days, HMAC), so the form comes pre-filled and the booking lands on that
  chat.
- **Customer messages** (Settings → Booking page → Messages to customers):
  confirmation, new time, cancellation and reminders, sent in the chat.
  Inside WhatsApp's 24-hour window as text; outside it, the chosen
  approved template ({{1}} name, {{2}} meeting, {{3}} date/time, {{4}}
  join link, {{5}} change/cancel link), otherwise skipped. Messenger
  outside 24 hours is skipped.
- **Reminders:** host picks up to four (default 1 day and 1 hour). Run by
  the existing `/api/automations/cron` job, so no new cron is needed.
  Each is claimed once in `meeting_notices`.
- **Host alerts:** in-app notification + push for new, moved and
  cancelled bookings, and a push before each meeting. "Meetings" switch
  in Settings → Notifications.
- **Chat note:** a strip above the composer shows the customer's next
  meeting and whether the confirmation/reminder reached them (or why not).
- Migration 082.

## Sprint 8: Calendar sync

1. **Any calendar app (Windows, Mac, phone):** a private ICS feed per
   member (`webcal://.../api/calendar/feed/<token>.ics`) to subscribe in
   Outlook desktop, Windows Calendar, Apple Calendar, Google, etc.
   Updates on the calendar app's own refresh. Token can be rotated.
2. **Busy times from any iCal URL** (Apple iCloud, Proton, Yahoo, a
   company calendar): paste its private iCal link; busy times block
   booking slots. Read every 15 minutes.
3. **Google Calendar** (OAuth, per member): busy times block slots;
   bookings are written as events with a Google Meet link and the
   customer as attendee, so Google emails the invite; changes made in
   Google (moved / deleted) flow back. Push channel + 15-minute
   fallback sync.
4. **Microsoft Outlook / 365** (OAuth via Microsoft Graph): same as
   Google, with a Teams link and Outlook invite email.
5. **Calendly** (personal access token + webhook): Calendly bookings
   show up in the CRM calendar and attach to the contact by email /
   phone; cancellations follow.
6. Tokens encrypted; refresh handled; disconnect removes them.
   Needs the owner to create a Google Cloud OAuth client and a
   Microsoft Entra app registration (step-by-step guide provided).

### Sprint 8 as built

- Migration 083: `calendar_connections`, `external_busy`, `calendar_feeds`
  (own rows only; token columns never readable from the browser). The
  double-booking rule now covers only CRM bookings and manual meetings,
  so Calendly bookings can't be rejected by it.
- **Change from the plan:** no Google / Microsoft push channels. Busy
  times refresh when they are 10 minutes old (on booking-page load) and
  every 15 minutes from the automations cron; changes made in Google /
  Outlook to our events are picked up by the same pass. Simpler and
  works on the Vercel Hobby plan.
- Manual meetings are mirrored too (their typed link is kept).
- Settings → Calendar sync: subscribe link (Apple / Outlook desktop /
  Google / Outlook.com buttons, rotate), Google, Outlook, iCal links (up
  to 5), Calendly. "Sync now" button.
- Week/day calendar view shows my own busy times as grey blocks.
- Calendly: webhook on paid plans, otherwise pulled every 15 minutes.
- iCal links are fetched with private-address blocking, a 3 MB cap and
  a 10 s timeout.
- Setup guide: `docs/calendar-integrations.md`. Env vars:
  `GOOGLE_CALENDAR_CLIENT_ID`, `GOOGLE_CALENDAR_CLIENT_SECRET`,
  `MICROSOFT_CALENDAR_CLIENT_ID`, `MICROSOFT_CALENDAR_CLIENT_SECRET`,
  optional `MICROSOFT_CALENDAR_TENANT`.

## Sprint 9: AI daily summary

1. **"Today" card** on the Calendar page: number of meetings today and
   a short AI summary of each (who, company, what they asked, last chat
   messages, deal stage), using the workspace's existing AI provider and
   fallbacks. Cached per person per day; "Refresh" button.
2. **Morning push** (optional, per person, at a chosen time): "You have
   4 meetings today: ..." opening the Calendar.
3. Works without AI configured (plain list, no summary text).

### Sprint 9 as built

- Migration 084: `meeting_digests` (one row per person per local day):
  caches the summary and records when the morning push went out.
- "Today" card above the calendar: count, a one-line AI overview, and per
  meeting the time, contact and company, deal stage, a chat link and a
  note of up to 30 words. Built from the contact, booking answers, meeting
  notes, the last 10 chat messages and the latest deal. Collapsible
  (remembered per device). The cache is rebuilt when the day's meetings
  change or on Refresh; a failed AI run is retried on the next visit.
- Uses the workspace's AI setup with its fallbacks; tokens are logged in
  AI usage. Without AI the list still shows, with a hint to turn it on.
- Morning summary push (Settings → Notifications, off by default, time
  of your choice): "3 meetings today: 10:00 Rahim (Acme), ..." opening the
  calendar. Sent once per day by the automations cron, within 2 hours
  after the chosen time; nothing on days without meetings. Plain list
  (no AI call in the cron).
- Covers your own meetings only (not the whole team).

---

# Lead hub (Sprints 10–13)

Goal: one place for every lead and customer, whatever the source.
Leads from Facebook Lead Ads, a Google Sheet or an Excel file land in a
shared Leads pool; agents claim them, call them from the softphone, log
the outcome and follow up. Everything said, noted and decided shows up
next to the chat and in one customer timeline.

Decisions (from the owner):
- **Sources:** Facebook Lead Ads directly **and** Google Sheet sync,
  plus Excel/CSV upload.
- **Leads page:** a separate Leads area with its own stages that each
  workspace sets up itself; a qualified lead converts into a pipeline deal.
- **Assignment:** new leads wait in an unassigned pool; agents claim them.
- **Calls:** outcome + note + optional follow-up reminder after each call.

Every lead is linked to a contact (matched by phone, then email), so the
same person's chats, calls, notes and meetings are always together.

| Sprint | Theme | Status |
| --- | --- | --- |
| 10 | Leads page, custom lead stages, pool, Excel/CSV import | Live |
| 11 | Lead sources: Facebook Lead Ads + Google Sheet sync | Live |
| 12 | Calling workflow: call log, outcomes, follow-ups, call queue | Live |
| 13 | One customer view: lead info in chat, unified timeline, automations | Built (not live) |

## Sprint 10: Leads page and custom stages

1. **Lead stages set by each workspace** (Settings → Lead stages): add,
   rename, colour, drag to reorder, delete (moving leads elsewhere).
   Each stage is Open, Won (qualified) or Lost. Starts with New,
   Contacted, Interested, Qualified, Not interested.
2. **Leads page** in the sidebar: list view (search, filter by stage,
   source, owner, follow-up date, "unassigned") and board view (drag
   between stages).
3. **Unassigned pool:** new leads have no owner; agents click "Claim".
   Admins can assign or reassign. New-lead count badge in the sidebar.
4. **Lead detail drawer:** contact info, source and form answers, stage,
   owner, follow-up date, notes, stage history, and buttons to call,
   open WhatsApp/Messenger chat, book a meeting.
5. **Convert to deal:** a qualified lead becomes a deal in a chosen
   pipeline (value, owner carried over); the lead keeps a link to it.
6. **Add leads by hand and import Excel (.xlsx) or CSV** with column
   mapping, duplicate detection (phone, then email) and a preview.
7. Contacts created from leads get the lead's source, so it shows
   everywhere the contact does.

### Sprint 10 as built

- Migration 085: `lead_stages`, `leads`, `lead_events` (read by workspace
  members; all writes through the server). An external lead (Facebook
  lead id, sheet row) can only be imported once.
- Leads page (sidebar, with an amber count of leads waiting in the pool):
  list view (search, stage, owner incl. "Unassigned pool" / "My leads",
  source, follow-up filters, load more) and board view (drag between
  stages; view choice remembered per device).
- Claiming is first-come: two agents can't take the same lead. Agents can
  return their own lead to the pool; admins assign or reassign anyone.
  Agents edit unclaimed leads and their own; admins edit all.
- Lead panel: call (softphone), open chat, email, stage, owner, follow-up
  date and time, editable details and value, form answers / extra
  details, notes and full history, turn into deal, delete (admins).
- Turn into deal: pick pipeline and stage; owner, value and latest chat
  carry over; the lead moves to the first Won stage.
- A lead with a phone is linked to the contact with that number (created
  if new); email-only leads link to a contact with that email if one
  exists. A person who is already a lead is recognised (phone, then
  email): adding by hand offers "open existing"; imports add the details
  to the existing lead and log "came in again".
- Excel (.xlsx) / CSV import: column matching with Facebook export
  columns recognised automatically, first + last name joined, extra
  columns kept as details, start stage, merge or skip duplicates,
  batches of 200 with progress, up to 10,000 rows, per-row errors.
- Settings → Lead stages (admins): add, rename, colour, reorder, type
  (open / won / lost). Default stages: New, Contacted, Interested,
  Qualified (won), Not interested (lost).
- Not done here (moved to Sprint 13): showing lead source on the
  contact page and in the chat panel.

## Sprint 11: Lead sources

1. **Facebook Lead Ads (direct):** connect the Facebook Page, pick which
   lead forms to import; leads arrive within seconds via Meta's webhook.
   Form questions map to lead fields (name, phone, email, company, custom
   answers kept on the lead). "Import recent leads" backfills the last
   90 days. Needs the Meta app to have the `leads_retrieval` permission
   (works for app admins without Meta review; guide provided).
2. **Google Sheet sync:** connect Google (same Google Cloud app as
   calendar sync, read-only Sheets access), pick the spreadsheet and tab,
   map columns once; new rows become leads every 5 minutes. Rows already
   imported are remembered, so edits or re-sorting don't duplicate.
3. **Source rules:** each form / sheet can set the starting stage and
   tags. Duplicate leads (same phone or email) are merged into the
   existing lead with a "came in again" note.
4. **Alerts:** in-app notification and push to agents when new leads
   land in the pool (per-person on/off).
5. Source health in Settings: last import, errors, "Sync now".

### Sprint 11 as built

- Migration 087: `lead_source_accounts` (connected Facebook Page / Google
  account per workspace, tokens encrypted, never readable by members),
  `lead_sources` (one per Facebook form or sheet tab, with rules and
  health), `leads.source_id`, and a `lead_new` notification type.
- Facebook Lead Ads: connect with the Messenger Page's token or a
  pasted Page token. All forms on the Page are added switched on (new
  forms are added automatically when their first lead arrives). Leads
  arrive through the existing Page webhook (`/api/messenger/webhook`,
  field `leadgen`); the cron also checks each form every 15 minutes as a
  safety net. "Import last 90 days" per form. Form answers become lead
  details; campaign and ad names are kept.
- Google Sheets: read-only Google sign-in (same Google Cloud app as
  calendar sync), paste a link, pick the tab, match columns (matched by
  header name, so moving columns is fine), optional unique-ID column.
  Synced every 5 minutes by the cron; rows are remembered by ID or by
  phone / email. Existing rows import on connect. "Sync now".
- Rules per form / sheet: on/off, starting stage, assign to a teammate
  or the pool, tag the contact.
- Alerts: one in-app notification + push per batch, to the assigned
  teammate or to every agent/admin for pool leads. New "New leads"
  switch in push settings. Alerts open the lead (`/leads?lead=…`).
- Settings → Lead sources shows each source's lead count, last lead,
  last check and errors. Setup guide: `docs/lead-sources.md`.
- Needs from the owner: subscribe the Meta app's Page webhook to
  `leadgen`, give the app Leads access, a Page token with
  `leads_retrieval`; and for Sheets a Google Cloud OAuth client
  (`GOOGLE_CALENDAR_CLIENT_ID` / `_SECRET`, not set yet on Vercel).

## Sprint 12: Calling workflow

1. **Call log:** every softphone call is recorded (who, when, which lead
   or contact), replacing the plain "called" notes.
2. **After-call card:** pops up when the agent comes back from a call:
   outcome buttons (customisable: No answer, Busy, Interested, Call back,
   Not interested, Wrong number), a note, an optional follow-up date and
   time, and the lead's stage, all in one step.
3. **Follow-ups:** "My follow-ups" list (overdue / today / upcoming),
   push reminder at the follow-up time, and included in the morning
   summary.
4. **Call queue:** "Start calling" on a filtered lead list dials the
   next lead after each logged call.
5. Call stats per agent (calls made, connected, interested) on the
   Leads page.

### Sprint 12 as built

- Migration 088: `calls` (every Call click: who, when, contact, lead,
  conversation, method, number, then outcome / note / follow-up),
  `account_calling.call_outcomes`, `leads.follow_up_notified_at`, a
  `call` lead event and a `lead_follow_up` notification.
- A Call click records the call and links it to the lead it was made
  from (else the contact's newest open lead). "Copy number" records
  nothing. The plain "📞 X called" note is replaced by a note written
  when the call is logged ("📞 Interested: wants a demo").
- After-call card: a corner card (doesn't block the page, survives a
  reload, shows on another device via the newest unlogged call) with
  outcome buttons, note, follow-up shortcuts (1 hour, tomorrow 10:00,
  3 days, next week, or a date) and the lead's stage. "No answer",
  "Busy" and "Call back" suggest tomorrow. Skip logs it without an
  outcome.
- Outcomes are editable in Settings → Calling (name, connected, good
  result, order; up to 12). Defaults: No answer, Busy, Interested, Call
  back, Not interested, Wrong number.
- Follow-ups: "My follow-ups" button on the Leads page (mine, due by end
  of today, soonest first, with a count). At the follow-up time the
  owner gets an in-app notification and a push (new "Follow-up
  reminders" switch). The morning summary now lists today's follow-ups
  too and is sent on days with follow-ups but no meetings.
- Calling list: "Start calling" takes the current filtered list (leads
  with a phone, not yet deals), shows one lead at a time with Call /
  Open / Skip / Stop, and moves on when the call is logged. The call
  itself still needs one click (browsers don't allow opening the
  softphone without a click).
- Call stats on the Leads page (chart button): calls, connected,
  interested and not-logged per agent, today / 7 / 30 days.

## Sprint 13: One customer view

1. **Lead info in the chat:** the inbox side panel shows the lead's
   stage (changeable), source and ad/form, form answers, owner, next
   follow-up, pinned notes and custom fields; stage and tags show as
   chips in the chat header.
2. **Notes upgrade:** pin, edit, delete own notes; notes from calls,
   leads and chats are the same notes everywhere.
3. **Customer timeline** on the contact page and in the chat panel:
   messages (per conversation), calls with outcomes, notes, lead stage
   changes, meetings, deals, in one list.
4. **AI briefing before a call or reply:** "What we know" summary from
   the timeline, using the existing AI setup.
5. **Automations:** new triggers for lead created, lead stage changed
   and call outcome; new step to move a lead's stage.

### Sprint 13 as built

- Migration 089: `contact_notes` gets `pinned`, `updated_at`, `lead_id`
  and `source` (chat / lead / call). Notes written on a lead that has a
  contact were moved into `contact_notes`, so there is one list of notes.
- Chat side panel: a lead card (stage you can change, source and form,
  owner, next follow-up, value, form answers, "Open"; "Add as lead" when
  the customer isn't one), the AI briefing button, the shared notes and
  the last 8 timeline entries. The chat header shows the lead stage and
  up to 3 tags as chips.
- Notes everywhere (chat, contact page, lead drawer) are the same list:
  pinned first; anyone can pin; the author (or an admin) can edit or
  delete. Each note shows where it was written (chat, lead, call).
- Timeline (contact page tab, chat panel): messages grouped per chat per
  day, calls with outcomes, notes, lead created / moved / converted,
  meetings and deals, newest first.
- "What we know": an AI briefing from the lead, notes, calls, meetings,
  deals and the last 40 messages, in the user's language, using the
  workspace's AI setup. Shown in the chat panel, the contact page and the
  lead drawer. Nothing is stored.
- Automations: new triggers "Lead Created", "Lead Stage Changed"
  (optionally a specific stage) and "Call Logged" (optionally a specific
  outcome); new step "Move Lead Stage". The step doesn't fire "Lead Stage
  Changed" again, so automations can't loop.

## Sprint 14: Client demo self-booking

Clients pick a free time themselves; the team accepts or declines.

### Sprint 14 as built

- Migration 092: `booking_pages.require_approval` (default on),
  `meetings.accepted_at`, meeting statuses `requested` and `declined`,
  the no-double-booking rule covers `scheduled` and `requested` (Calendly
  and calendar imports still left out, as in 083), notification type
  `meeting_requested`, flow step `send_booking`.
- Busy times: the booking page shows every time in working hours; taken
  ones are greyed out and say "Busy", with no name or reason. Waiting
  requests count as taken.
- Requests: with approval on, a booking is saved as a request. The page
  says "Request sent" and shows no join link. The client gets a "we got
  your request" message and can move or withdraw it from the manage link
  (withdrawn = cancelled, which frees the time).
- Accept / Decline (host or admin only) in the meeting sheet, the chat's
  meeting note and a "Waiting requests" list on the Calendar page (the
  push alert opens it). Accept is refused if the time has passed, the
  client moved the request after it was opened, or there is no meeting
  link (none typed, no link on the meeting, no fixed link, no Google or
  Outlook calendar that creates one). Accepted: the client gets the join
  link; declined: a link to pick another time. Moving an accepted demo
  keeps it accepted. Reminders count from when it was accepted.
- When a message can't reach the client (WhatsApp outside 24 hours and no
  template chosen, Messenger outside 24 hours, send failed), the CRM says
  "The customer was not notified" with the reason: a warning after Accept
  or Decline, on the waiting list, and in the chat's meeting note.
- Booking page settings: "Approve bookings first" switch.
- Flows: new step **Book a demo**: text plus a button that opens the
  client's own booking link (WhatsApp cta_url, Messenger web_url). Choose
  the member and meeting type, or use the chat's assigned agent and their
  first type. If no link can be made, or the send fails, the chat goes to
  a person.

---

## Sprint 15: Duplicate detection and merging

Branch `feature/duplicate-merge`, migration `093_duplicates.sql`, one
commit per part.

1. **Matching.** Workspace default country (Bangladesh, +880). One shared
   reader (`src/lib/phone/normalize.ts`) turns +880, 880, 00880, a
   leading 0, spaces, dashes and Bangla digits into +8801XXXXXXXXX; any
   number that doesn't fit is kept as typed, never guessed. Emails compare
   trimmed and lower case. Lookups reach every saved spelling; saved
   numbers are not rewritten.
2. **Finding duplicates.** `duplicate_suggestions` holds each pair of
   contacts or leads once. Strong = same phone in any format. Possible =
   same email with a different phone, a shared number (3+ records), a
   shared mailbox (info@), a phone/email typed in a chat, or a lead whose
   phone and email sit on two contacts. A similar name alone never
   matches. Checked on every save, plus an admin "Scan for duplicates" in
   batches of 200. A failed check never blocks saving.
3. **AI.** Code finds values; AI only says whether a value typed in a
   chat is the customer's own (code re-checks it is in the message) and
   writes a one-line reason for possible matches. Chat text is quoted as
   data. AI never merges; everything works without it.
4. **Asking.** Duplicates page with a count, notices on the lead, contact
   and chat, a side-by-side view with a choice per differing field, and
   Merge / Not a duplicate / Later. A new lead only updates an existing
   one on the same phone; an email-only match makes a suggestion.
5. **Merging.** `merge_contacts` / `merge_leads`: one transaction, both
   rows locked, every foreign key moved (found from the catalog), WhatsApp
   and Messenger kept, two different ids of one kind refused, one
   conversation per contact per channel, choices required when stage,
   owner or deal differ, no deal deleted, nothing sent, `merge_log` keeps
   a full copy. Agents merge only records they can edit.
6. **Tests.** Phone formats, emails, shared numbers and mailboxes, chat
   values and AI answers, permissions, failed checks, and SQL tests on an
   in-memory Postgres (two formats of one number, WhatsApp + Messenger,
   refused merges, halfway failure, second merge of the same pair, lead
   choices).

Not tested: two merges at exactly the same moment on a real database
(PGlite has one connection; the row locks are standard Postgres), and the
screens signed in.

## Sprint 16 (CC1): Roles and permissions

First of the call-center sprints (plan: `docs/call-center-plan.md`).
Migration 094.

- Settings → Roles & permissions: owners and admins create, rename and
  delete roles. Each role has an access level (Admin, Member, Read-only —
  the older account role every existing check uses) and call-center
  permissions: see all leads, assign and pull back leads, Filters menu,
  export, team calls, recordings and QA, team tasks, bulk email,
  leaderboard.
- Four ready roles per workspace: Admin, Team lead, Agent, Viewer.
  Members were moved to the ready role for their level; the owner keeps
  everything.
- Members page and invites pick a role; an invite's role is given when
  the person joins.
- Team leads (leads.assign) can now assign, reassign and edit any lead.
- `has_permission(account, permission)` in SQL for the row rules in CC2.
- Visibility does not change yet: agents still see all leads until CC2.

## Sprint 17 (CC10): Mixpanel and other data sources

Built ahead of CC2–CC9 at the owner's request. Migration 095. Guide:
`docs/data-sources.md`.

- Settings → Data sources → Mixpanel: service account, project, region;
  match leads by a profile property (e.g. `$phone`, `$email`) or by
  distinct_id against the lead's phone, email or new **App user id**.
  Test connection lists event names.
- Activity fields: happened, number of times, first time, last time,
  value from the latest event, profile value; optional "last N days".
- Sync: `/api/data-sources/cron` (every 15 min at cron-job.org) runs each
  connection at its own interval. Each sync matches up to 100 new leads,
  refreshes profile values daily, exports only the events the fields use
  (7 days at a time from the lookback), and recomputes the fields.
- Generic webhook `/api/data-sources/ingest` with a bearer token for any
  other system; fills the same fields.
- Lead drawer: App activity card.
- Not tested against a real Mixpanel project (client tested with
  recorded responses).

## Sprint 18 — CC2: role-based lead visibility
- Agents see only leads assigned to them; no shared pool. Members with
  `leads.view_all` (owner, admin, team lead) see every lead.
- Lead history, app activity and a lead's calls follow the lead. Other calls:
  `calls.view_all`, or your own. Call stats show only your own numbers
  without `calls.view_all`.
- Contacts and Inbox stay shared; on a contact page a teammate's lead and
  calls stay hidden.
- Adding a lead someone else already has says it is assigned to a teammate,
  without showing it. Claiming from the pool needs `leads.view_all`.
- Same rules in the database (migration 096) for direct reads.

## Sprint 19 — CC14: leads dashboard
- Conversations / Leads picker on the Dashboard; the choice is remembered.
- Leads view: attention tiles (unassigned, overdue follow-ups, gone quiet),
  new leads, won, win rate and calls against the previous period, leads
  over time, by stage, by source, team table and recent lead activity.
- Agents see only their own numbers (CC2); admins and team leads can pick
  one agent. Same date ranges as the current dashboard.

## Sprint 20 — CC3: stage-change reasons
- Settings → Lead sources: reasons for every stage or for one stage, each
  on/off, and "Reason required" on/off.
- Moving a lead (board drag, lead drawer, contact lead card, after-call
  card) asks why, with an optional note; cancelling keeps the stage.
- Saved with the move in the lead's history and the contact timeline; the
  label is kept even if the reason is later renamed or deleted.
- Migration 097.

## Sprint 21 — Softphone connection per person
- Each person has their own phone-system connection (user id / extension,
  API key and secret, stored encrypted; only the last 4 characters shown).
- Set up by the person (while "People set up their own" is on) or by anyone
  with the new **Manage others' softphone settings** permission (Admin and
  Team lead), in Settings → Calling.
- Call requests carry the agent's own connection and the CRM call id.
- Call events from the phone system (`/api/phone/events`, signed with the
  integration secret) update the call or record a new one for the person
  whose user id they carry, with length and recording link.
- Migration 098. Guide: docs/softphone.md.

## Sprint 22 — CC4: Tasks
- New **Tasks** menu: Today, Overdue, Upcoming, No date, Done. People with
  "See team tasks" can switch to everyone's or one person's tasks. A red
  badge counts my tasks that are due.
- A task has a type (Settings → Lead sources → Task types), a description,
  a due time, a priority, the lead or contact, and who it is for. Only
  people who can assign leads or see team tasks can give tasks to others.
- The lead drawer lists the lead's tasks, with Add task.
- Due tasks remind their person (in-app + push); a task given to someone
  else notifies them.
- A lead's follow-up is now a follow-up task, kept in step with the
  follow-up date (lead drawer, after-call card, new leads). Existing
  follow-up dates became tasks in the migration.
- Migration 099.

## Sprint 23 — CC5: Agent call screen
- One screen per lead for calling (`/leads/<id>/call`), opened from the
  lead drawer or the calling list: client details, a big Call button, stage
  (with reason), follow-up, form answers, the briefing; the script; and
  tabs for the lead's calls (length, outcome, note, recording link),
  activity, tasks and notes.
- Call scripts in Settings → Calling: shown by stage, source and campaign
  text (most specific first), with {{first_name}}-style fields filled in
  and fallbacks ({{first_name|there}}).
- Next lead / Skip through the calling list; with no list, "Call my
  follow-ups due" starts one.
- Migration 100.

## Sprint 24 — CC6 + CC7: Calls menu, call activity, recordings and QA
- New **Calls** menu: Activity tiles (today / 7 / 30 days; team and per
  agent for people with "See all calls"), the call log with filters
  (dates, agent, outcome, direction, with recording, not logged, search),
  a keypad dialer (finds the contact or lead for a number, or saves a new
  contact to call), QA and My scores.
- Settings → Calling: pick the tiles and their order; each outcome can be
  marked Unreachable (alongside Connected and Good result); a QA
  scorecard (criteria scored 0–n points).
- Recordings from the phone system are copied into private storage and
  played through short-lived links, only for the call's agent and people
  with QA permission.
- QA: reviewers score calls against the scorecard and leave a comment;
  agents see their own scores and average.
- Migration 101.

## Sprint 25 — CC8: Filters menu
- New **Filters** menu (for roles with "Use the Filters menu"): build
  groups of conditions joined by AND / OR on lead and contact fields,
  stage and stage type, owner, source and campaign, dates (last / next
  N days, before, after, on), calls (count, connected, last call, last
  outcome), open and overdue tasks, tags, custom fields and app activity.
- Save filters, keep them private or share them with the team (results
  are always limited to the leads each person can see).
- From the results: open a lead, call them one after another, assign
  them all (or the picked ones) to a teammate ("Assign and pull back
  leads"), or export a CSV ("Export leads").
- Migration 102.

## Sprint 26 — CC9: Lead distribution
- For roles with "Assign and pull back leads": share out a filter
  result (Filters → Share out) or picked leads (Leads → Share out) among
  chosen agents: evenly, evening out workload, by hand (set how many
  each person gets), or with an AI suggestion.
- AI suggestion: the app works out each agent's open leads, follow-ups
  due and 90-day win rate (overall and by source); the AI proposes a
  split with a reason per person; the team lead sees it and confirms.
  The AI never assigns on its own; if its answer can't be used, a split
  from workload and results is shown instead, marked as such.
- Pull back (Leads → Pull back): take open leads from one or more
  agents, then unassign them or share them out again.
- Everyone who gets leads gets an alert and a push; each lead's history
  says how it moved. Up to 2,000 leads at a time. No migration.

## Sprint 27 — CC10 finish, CC11 My day, CC12 bulk email
- CC10: app activity (from Mixpanel or other sources) now feeds the AI
  "What we know" briefing as well as the call screen.
- CC11 My day (menu → My day): today's meetings, tasks due (overdue
  marked), leads assigned today, how many open leads were never called,
  and "Call these first": up to 10 leads ranked by code (overdue
  follow-up, due today, new and not called, never called, last call
  missed, quiet a week, high value), each with its reasons, and one
  button to call them in order. With AI set up, a short written plan
  for the day (cached per person per day, rewrite on demand). The AI
  gets facts only, no phone numbers or emails.
- The morning push (per person, Settings → notifications) also counts
  tasks and new leads and opens My day.
- CC12 bulk email (needs "Send bulk email"): Filters → Email, or pick
  leads → Email. Write subject and message with placeholders; preview
  shows who gets it, who is skipped (no address, duplicate, unsubscribed)
  and sample copies. Sending runs in batches (now, then each cron run)
  within the workspace's daily limit (default 300, admins change it on
  Email → Bulk email). Progress, per-person result, stop sending.
- Every bulk email has an unsubscribe link and List-Unsubscribe headers
  (one-click). Unsubscribing asks for a confirm click, so link scanners
  don't unsubscribe anyone. The do-not-email list can be searched and
  edited by hand. Each sent copy shows in the person's email history.
- Migrations 103, 104.

## Sprint 28 — CC13: Leaderboard and incentives
- Leaderboard (menu → Leaderboard), for every member: each agent's won
  leads, sales value (in the workspace currency; won leads in other
  currencies are counted beside it), calls, connected calls and win rate,
  for today, this week (from Monday) or this month, in the viewer's time
  zone. Rank by any of them; ties share a place; top three get medals.
  Only names and counts are shown, never lead details.
- Won and win rate use leads moved to a won or lost stage (or turned
  into a deal) in the period, credited to the lead's owner.
- Admins (Targets and incentives): targets per metric and period, for
  each person or one person (a person's own target wins). Everyone sees
  their own progress bars; reached targets show green in the table.
- Incentive rules: title, details, optional metric and period, shown or
  hidden; shown as cards at the top of the board. The CRM pays nothing.
- Migration 105.

## Sprint 29 — App users
- Menu → App users (permission "See app users"; Admin and Team lead by
  default): every account created in your app, newest first. Search by
  name, email, phone or id; filter by sign-up date, recent activity, lead
  or not, source; sort; 50 per page; counts at the top.
- Side panel: profile, details, linked lead (stage, owner), totals per
  event (count and time), and the activity timeline: each event's time,
  duration, extra details, recording (plays audio/video links inline) and
  transcript. Older activity on demand.
- Call / Email from the panel. Not a lead yet: after a confirm, a lead is
  made (source "App", owned by you) and linked, then the call screen or
  email opens. Picked users who are leads can get a bulk email.
- Sync from Mixpanel: all profiles once a day, profiles seen since the last
  sync in between; the events you pick, with duration / recording /
  transcript properties.
- Sync from your database: Postgres or MySQL, admin-written accounts and
  events queries with :since, read-only transaction, 15 s limit, 5,000 rows
  a batch, public hosts only, address stored encrypted; Test button.
- Linking: by app user id, phone or email, only on a single match; leads
  added later get linked on later syncs. The sync never creates leads.
- Fix: the leaderboard now needs "See the leaderboard".
- Migration 106. New packages pg and mysql2.

## Sprint 30 — App users fixes
- Side panel: proper padding (no longer cut off at the edges or under the
  close button); long property values wrap.
- App users list sorted by last seen first by default.
- Matching with leads, every sync checks all app users (it used to check
  1,000 per sync). Admins choose what to match on in Settings → Data
  sources → App users → Match with leads: app user id, phone, email, name
  (full names of two words or more, only when one lead and one app user
  have it) and their own rules ("app property = lead field": phone,
  email, name, company, app user id). A value links only when exactly one
  lead has it. Turning a rule off undoes its links; links made by hand
  stay. The panel shows how each person was linked. A lead with one
  linked app user gets its app user id filled in.
- Send buttons stay on the right in dialogs on every screen size.
- Migration 107.

## Sprint 31 — Email templates (CC15)
- Email → Templates: saved templates with a drag-and-drop design view
  (heading, text, image, button, divider, spacer, columns, social links,
  footer, HTML), an HTML view, and a desktop/phone preview.
- Starters: blank, welcome, follow-up, meeting reminder, newsletter.
- Fields ({{contact.first_name|there}} and more) in subject and body;
  "Send test" emails yourself. Image upload (png, jpeg, gif, webp, 4 MB).
- Use a template in a single email, a bulk email and the automation
  "Send email" step. HTML is cleaned before sending (no scripts, forms or
  plain-http images); bulk emails keep the unsubscribe link.
- New permission: Manage email templates (Admin and Team lead).
- Migration 108.

## Sprint 32 — Mixpanel sync and search fixes
- Events are read on every sync, not only after all profiles are read.
- Every event is kept (except a skip list you can edit) with all its
  properties; App users search covers name, email, phone, id, every
  profile property, event names and event properties.
- Sign-up time from a profile property, events (earliest of "Sign up
  completed" / "Account created"), or both. Matched by user id, then
  $user_id, then the event's Email. An earlier time is never replaced by
  a later one.
- One-time import of past sign-ups over a chosen date range.
- Times without a zone (like $last_seen) are read in the Mixpanel project's
  time zone (setting; defaults from the account's country, Asia/Dhaka for
  BD). Changing the zone re-reads all profiles so stored times are fixed.
- Migration 109 (search; enables pg_trgm).

## Sprint 33 — Duplicates merge: edit before merging
- The merge screen has a "Merged result" column: edit name, phone, email
  and company, or copy a value from either record with the arrow.
- Merging into a WhatsApp chat no longer stops when another number is
  chosen: the phone stays the chat's number and the other number is kept
  as the new "Second phone". The number not kept is never lost.
- Second phone shown and editable on the lead panel.
- Migration 110.
