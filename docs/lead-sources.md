# Lead sources: Facebook Lead Ads and Google Sheets

Settings → **Lead sources** brings leads in automatically. New leads go
to the **Leads** page (unassigned pool unless a source assigns someone),
agents get an alert, and the same person coming in twice is merged into
one lead with a "came in again" note.

Each form or sheet has its own rules:

- **On / off**
- **Start in stage** (default: the first open stage)
- **Assign to** a teammate, or leave in the unassigned pool
- **Tag the contact** with one of your contact tags

## Facebook Lead Ads

Leads from Facebook and Instagram lead forms arrive within seconds via
the Page webhook. As a safety net the app also checks each form every
15 minutes, so a missed webhook never loses a lead.

### 1. Meta app: add the `leadgen` webhook field

Use the same Meta app as Messenger.

1. developers.facebook.com → your app → **Webhooks** → object **Page**.
2. The callback URL is already
   `https://<your-domain>/api/messenger/webhook` (from the Messenger
   setup). Click **Subscribe** next to the **leadgen** field.

Messenger must stay connected (Settings → Messenger) because its verify
token is what Meta checks for this callback.

### 2. Give the app access to leads

1. Meta Business Suite → **Business settings** → **Integrations** →
   **Leads access**.
2. Choose your Page → **CRMs** → add your Meta app.

Without this, Facebook returns "permission denied" for leads even with a
valid token.

### 3. Get a Page access token

The token needs these permissions: `leads_retrieval`,
`pages_manage_ads`, `pages_manage_metadata`, `pages_read_engagement`,
`pages_show_list`. For your own app no Meta review is needed while you
(an app admin) are the one creating the token.

1. Open the **Graph API Explorer** (developers.facebook.com/tools/explorer).
2. Pick your app, add the permissions above, **Generate access token**.
3. Change the request to `me/accounts` and submit. Copy the
   `access_token` of your Page.

Tip: exchange the user token for a long-lived one first (Access Token
Debugger → **Extend access token**) and then read `me/accounts`. Page
tokens obtained that way don't expire.

If your Messenger Page token was created with these permissions, you can
press **Use my Messenger Page** instead of pasting a token.

### 4. Connect

Settings → Lead sources → paste the token → **Connect**. Every lead form
on the Page appears, switched on. Press **Import last 90 days** on a
form to bring in older leads (Facebook keeps 90 days).

## Google Sheets

Rows in a connected sheet tab become leads every 5 minutes. The first
row must hold column names. Columns are matched by name, so moving
columns around keeps working. Rows already imported are remembered by a
unique ID column if you pick one, otherwise by phone / email, so editing
or re-sorting the sheet never creates duplicates.

### 1. Google Cloud app (one time)

This is the same app calendar sync uses. If you already set it up for
calendars, skip to step 4.

1. console.cloud.google.com → create a project (or pick one).
2. **APIs & Services → Library**: enable **Google Sheets API** (and
   **Google Calendar API** if you also want calendar sync).
3. **OAuth consent screen**: External; add the scope
   `.../auth/spreadsheets.readonly`. Set **Publishing status** to
   **In production**. (In "Testing" mode Google ends the connection
   after 7 days.) Google shows an "unverified app" warning to the
   person connecting until the app is verified; for your own workspace
   you can click through it.
4. **Credentials → Create credentials → OAuth client ID** → Web
   application. Authorised redirect URIs:
   - `https://<your-domain>/api/leads/sources/google/oauth`
   - `https://<your-domain>/api/calendar/oauth/google` (calendar sync)
5. In Vercel → Project → Settings → Environment Variables (Production),
   add `GOOGLE_CALENDAR_CLIENT_ID` and `GOOGLE_CALENDAR_CLIENT_SECRET`,
   then redeploy.

### 2. Connect

Settings → Lead sources → **Connect Google Sheets** (an admin signs in
with a Google account that can open the sheets; access is read-only) →
**Add a sheet** → paste the link → pick the tab → check the column
matches → **Connect sheet**. Existing rows are imported right away.

## Alerts

When leads arrive, everyone who can work leads gets an in-app
notification (and a push, if they turned push on), or only the assigned
teammate when the source assigns one. A batch gives one alert ("12 new
leads"), not one per lead. Each person can switch these off in Settings
→ Push notifications → **New leads**.
