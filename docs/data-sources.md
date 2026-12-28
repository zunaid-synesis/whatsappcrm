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
   - **A profile property** (most apps): e.g. `$phone` or `$email` on the
     user's profile, compared with the lead's phone or email. Phones match
     in any format (`+8801712345678`, `01712345678`, `8801712345678`).
   - **The user id (distinct_id)**: when your app calls
     `mixpanel.identify()` with the phone, email or its own user id. For
     an app user id, type it into the lead's **App user id** box.
5. Save. The first sync reads back the number of days you chose
   (default 90), 7 days per sync, then keeps up from there.

## 2. Activity fields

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
