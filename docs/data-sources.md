# Data sources: Mixpanel and other systems (CC10)

Show app activity on each lead: "App installed", "Meetings conducted",
"First meeting time" and anything else your app tracks.

## 1. Mixpanel

1. In Mixpanel go to **Organization settings → Service accounts** and
   create one. Give it the **Consumer** role on your project. Copy the
   username and secret (the secret is shown once).
2. Find the **project id** in **Project settings → Overview**, and the
   data region (US, EU or India) your project uses.
3. In the CRM open **Settings → Data sources → Mixpanel**, fill these in
   and press **Test connection**. It lists your event names.
4. Choose how a lead is found in Mixpanel:
   - **A profile property** (most apps): tick **Phone**, **Email** or both
     and name the profile property for each (default `$phone` and
     `$email`). They are tried in order: phone first, then email when the
     phone finds nobody. Phones match in any format (`+8801712345678`,
     `01712345678`, `8801712345678`); emails ignore upper/lower case.
   - **The user id (distinct_id)**: when your app calls
     `mixpanel.identify()` with the phone, email or its own user id. Tick
     one or more; for an app user id, type it into the lead's **App user
     id** box.
5. Save. The first sync reads back the number of days you chose
   (default 90), 7 days per sync, then keeps up from there.

## 2. Activity fields

**Profile properties in bulk:** press **Add profile properties**. The CRM
reads a page of your Mixpanel profiles, lists every property it finds
(most common first, with a sample value) and adds the ones you tick as
"Profile value" fields. Their values arrive with the next sync, which
starts straight away, and are refreshed once a day.

Settings → Data sources → **Activity fields**. Each field shows one thing:

| Shows | Example | Settings |
|---|---|---|
| Happened (yes / no) | App installed | event `App Installed` |
| Number of times | Meetings conducted | event `Meeting Completed` |
| First time | First meeting time | event `Meeting Completed` |
| Last time | Last seen in app | event `App Opened` |
| Value from the latest event | Next meeting time | event `Meeting Booked`, property `meeting_time` |
| Profile value | Plan | profile property `plan` |

"Only the last N days" limits a field to recent events (e.g. meetings in
the last 30 days). Values show in the lead drawer under **App activity**.

## 3. Schedule

Add one more job at cron-job.org (same as the other two):

- URL: `https://<your CRM>/api/data-sources/cron`
- Every 15 minutes, header `x-cron-secret: <AUTOMATION_CRON_SECRET>`

Each connection syncs only as often as its own **Sync every** setting.
Mixpanel allows about 60 API calls an hour per project; one sync uses
1–4. **Sync now** in Settings runs one straight away (6 an hour).

## 4. Other systems (webhook)

Settings → Data sources → **Other systems** → Turn on. Copy the token
(shown once). Then send:

```
POST https://<your CRM>/api/data-sources/ingest
Authorization: Bearer <token>
Content-Type: application/json

{
  "lead": { "phone": "+8801712345678" },          // or "email", or "app_user_id"
  "events": [
    { "name": "Meeting Completed", "time": "2026-12-28T10:00:00Z", "id": "mtg-881",
      "properties": { "meeting_time": "2026-12-29T09:00:00Z" } }
  ],
  "profile": { "plan": "pro" }
}
```

- Up to 100 events per call; `id` makes resending safe.
- `200 {matched: true}`: stored. `202 {matched: false}`: no lead with that
  phone, email or app user id (nothing stored).
- These events fill the same activity fields as Mixpanel.

## What is stored

Only the events your fields use, for leads that matched, with up to 30
simple properties each; plus the profile properties your fields use.
Disconnecting Mixpanel deletes its matches and events.

## 5. App users (every account in your app)

Menu → **App users** lists every account created in your app, with its
activity in a side panel (app opened, meeting started, meeting length,
transcript, recording, any event you choose). Needs the **See app users**
permission (Admin and Team lead have it; add it to other roles in
Settings → Roles).

Set it up in **Settings → Data sources → App users**, from either or both:

**From Mixpanel** (uses the connection above)
1. Turn on **Sync all accounts from Mixpanel**. Every Mixpanel profile
   becomes an app user. Check the profile properties for name, email,
   phone and sign-up time (defaults `$name`, `$email`, `$phone`, `$created`).
2. **Load event names** and tick the events to keep (up to 50).
3. Optional: the event property holding a duration (and its unit), a
   recording link (https) and a transcript. Mixpanel keeps text short, so
   long transcripts usually come from your database.
4. Save. All profiles are read once a day; in between, only profiles seen
   since the last sync (up to 8,000 a sync, the rest next time).

**From your database** (Postgres or MySQL/MariaDB)
1. Create a database user that can only read the tables you need.
2. Enter the connection address (`postgres://user:pass@host:5432/db` or
   `mysql://user:pass@host:3306/db`). It is stored encrypted and never shown
   again. The host must be reachable from the internet (self-hosted:
   set `DATA_SOURCE_ALLOW_PRIVATE_HOSTS=true` to allow a private address).
3. Accounts query: must return `id`; also used: `name`, `email`, `phone`,
   `created_at`, `last_seen_at`, `updated_at`. Other columns show as
   profile details. Use `:since` for "changed since the last sync":
   ```sql
   SELECT id, full_name AS name, email, phone, created_at, updated_at, plan
   FROM users WHERE updated_at >= :since
   ```
4. Events query (optional): must return `user_id`, `name`, `occurred_at`;
   also used: `id`, `duration_seconds`, `recording_url`, `transcript`.
   ```sql
   SELECT id, user_id, 'Meeting' AS name, started_at AS occurred_at,
          duration_seconds, recording_url, transcript
   FROM meetings WHERE started_at >= :since
   ```
5. **Test**, then **Save**. Each query runs as one SELECT in a read-only
   transaction, 15 seconds at most, 5,000 rows a time (a full batch
   continues two minutes later).

**Leads:** an app user is linked to a lead with the same app user id,
phone or email (only when exactly one lead matches). No lead is created
by the sync. Calling or emailing someone who isn't a lead yet makes one
(source "App", owned by you) after you confirm, so the work is logged.
Picked app users who are leads can get a bulk email.

Syncs run with the `/api/data-sources/cron` job (section 3). Events older
than 400 days are removed. Removing a source deletes its app users and
their activity from the CRM (never from Mixpanel or your database).
