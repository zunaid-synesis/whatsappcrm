# Calendar integrations: one-time setup

Each team member connects their own calendar in **Settings → Calendar sync**.
Before the Google and Outlook buttons work, the workspace owner registers the
app once with Google and once with Microsoft and puts the keys in Vercel.

Two parts need no setup at all:

- **Subscribe link** (Windows Calendar, Outlook desktop, Apple Calendar,
  phones): works straight away.
- **iCal links** and **Calendly**: each member pastes their own link or token.

Your site address below is written as `https://YOUR-SITE`. For this
deployment it is `https://wacrm-kappa-inky.vercel.app`.

---

## Google Calendar

1. Go to <https://console.cloud.google.com/> and create a project (for
   example "CRM Calendar"), or pick an existing one.
2. **APIs & Services → Library**: search for **Google Calendar API** and
   click **Enable**.
3. **APIs & Services → OAuth consent screen** (Google Auth Platform):
   - **User type:** *Internal* if your team uses Google Workspace on one
     domain (no review needed). Otherwise *External*.
   - App name, support email, developer email: fill in.
   - **Data access / Scopes:** add `.../auth/calendar.events`, plus
     `openid` and `email`.
   - For *External*: leave it in **Testing** and add each team member's
     Gmail address under **Test users** (up to 100). Testing mode asks
     members to sign in again every 7 days; to avoid that, publish the app,
     which needs Google's verification for the calendar scope.
4. **APIs & Services → Credentials → Create credentials → OAuth client ID**:
   - **Application type:** Web application.
   - **Authorized redirect URI:** `https://YOUR-SITE/api/calendar/oauth/google`
     (add `http://localhost:3000/api/calendar/oauth/google` too to test
     locally).
   - Create, then copy the **Client ID** and **Client secret**.
5. In Vercel (Project → Settings → Environment Variables, Production) add:
   - `GOOGLE_CALENDAR_CLIENT_ID` = the client ID
   - `GOOGLE_CALENDAR_CLIENT_SECRET` = the client secret
6. Redeploy. The **Connect Google Calendar** button appears for everyone.

## Microsoft Outlook / 365

1. Go to <https://entra.microsoft.com/> → **Applications → App
   registrations → New registration**.
   - **Name:** CRM Calendar.
   - **Supported account types:** "Accounts in any organizational directory
     and personal Microsoft accounts" (works for everyone), or "this
     organizational directory only" for your company accounts only.
   - **Redirect URI:** platform **Web**,
     `https://YOUR-SITE/api/calendar/oauth/microsoft`.
2. On the app's page, copy the **Application (client) ID**.
3. **Certificates & secrets → New client secret**: pick an expiry (up to
   24 months; set a reminder to renew it) and copy the **Value** right away.
4. **API permissions → Add a permission → Microsoft Graph → Delegated**:
   `Calendars.ReadWrite`, `User.Read`, `offline_access`, `openid`, `email`.
   If your organization requires it, click **Grant admin consent**.
5. In Vercel add:
   - `MICROSOFT_CALENDAR_CLIENT_ID` = the client ID
   - `MICROSOFT_CALENDAR_CLIENT_SECRET` = the secret value
   - Only if you chose "this organizational directory only":
     `MICROSOFT_CALENDAR_TENANT` = your Directory (tenant) ID
6. Redeploy.

Teams links are made for work and school accounts. Personal Outlook.com
accounts get the event and invite without a Teams link; the booking page's
fixed meeting link is used instead.

---

## What each member sees

- **Google / Outlook:** busy times block their booking slots (refreshed every
  10 to 15 minutes, and on demand when someone opens their booking page).
  New bookings go into their calendar with a Meet / Teams link, and the
  customer is invited, so Google / Microsoft send the invite email. Moving
  or deleting the event in their own calendar moves or cancels it in the
  CRM, and the customer gets the WhatsApp/Messenger update.
- **iCal link:** busy times only.
- **Calendly:** bookings appear in the CRM calendar. Instant on paid
  Calendly plans (webhook), otherwise within 15 minutes.

Tokens are stored encrypted. **Disconnect** deletes them (and revokes the
Google grant).

## Scheduled sync

Calendars are synced by the same scheduled job as reminders and automations:
`GET https://YOUR-SITE/api/automations/cron` with the `x-cron-secret` header.
Every 5 minutes is a good interval.
