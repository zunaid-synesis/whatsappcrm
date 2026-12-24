# Sprint plan: branding, installable app, softphone, security

Started 2026-12-24. Each sprint ends green (tests, typecheck, lint, build)
and with one commit. Going live (Supabase migration, GitHub push, Vercel
deploy) happens only after the owner approves it.

| Sprint | Theme | Status |
| --- | --- | --- |
| 1 | Custom branding | Built (not live) |
| 2 | Installable app + mobile optimization | In progress |
| 3 | Softphone click-to-call | Planned |
| 4 | Security review (runs in parallel, read-only) | Done: report in docs/security-review.md (local only) |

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
