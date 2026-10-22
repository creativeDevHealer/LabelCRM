# Google Calendar + Email integrations

> **Current behaviour (BUG-014, 2026-10-23) — supersedes the "one-way" notes
> below.** Sync is two-way and decided by the event's CALENDAR:
> a Label calendar with `external_calendar_id` (a Google mirror, or the Tasks
> mirror) syncs both ways with THAT Google calendar; a local calendar never
> touches Google. Decision table: `sync-plan.ts`; Label write paths:
> `label-writes.ts`. Removing a Google calendar from Label never calls Google —
> it goes to the Recycle Bin and is listed in `removed_google_calendars`, which
> the importer skips until it is restored from the bin or Google is reconnected.

## Spec 9.1 — Google Calendar ONE-WAY sync (Google → CRM)

Per the client's clarification, sync is **one-way**: Google events
appear in the CRM calendar, but CRM events do NOT push to Google.
Local CRM events stay local.

### What's shipped

- OAuth 2.0 flow: `/api/integrations/google-calendar/connect` → Google consent → `/callback` → tokens stored on `user_integrations` row
- Token refresh (handles 1h access-token expiry transparently)
- `syncGoogleCalendarAction()` PULLS Google events into the CRM (creates new rows, mirrors deletes). Does NOT push.
- Auto-sync: while the calendar page is open and Google is connected, the page calls the sync every 2 minutes
- First-class `external_id` + `source='google'` columns (migration `20260610160000`) — no more `gcal:<id>` tag leaking into the UI's participants section
- Incremental sync via Google's `syncToken` (avoids re-pulling on every sync)
- Disconnect action clears tokens AND deletes every `source='google'` event so the CRM calendar reflects the severed connection

### How a user connects

1. Visit `/dashboard/integrations`
2. Click the Google Calendar tile → "התחבר עם Google"
3. Browser redirects to Google consent screen
4. User picks their Google account + approves calendar.events + calendar.readonly scopes
5. Google redirects back to `/api/integrations/google-calendar/callback` with `code`
6. The callback exchanges the code for tokens, stores them, redirects to `/dashboard/integrations?gcal=connected`

### Required env vars

```
GOOGLE_CLIENT_ID=...
GOOGLE_CLIENT_SECRET=...
NEXT_PUBLIC_SITE_URL=https://yourdomain.com  # for the redirect URI
```

Set up in Google Cloud Console:
1. Create OAuth 2.0 Client ID (Web Application)
2. Authorized redirect URI: `<NEXT_PUBLIC_SITE_URL>/api/integrations/google-calendar/callback`
3. Enable Google Calendar API under APIs & Services → Library
4. On the OAuth consent screen, add scopes: `.../auth/calendar.events`, `.../auth/calendar.readonly`, `openid`, `email`

### What's NOT shipped yet (follow-ups)

- **Push notifications (webhooks)** — Google supports a `watch` endpoint that POSTs to our server when a calendar changes. Wiring this would replace the 2-minute polling with instant sync. ~3 days of work.
- **UPDATE mirroring** — currently only creates and deletes from Google sync down. When you edit an event's title/time in Google, the next sync doesn't update the existing CRM row (it only adds new ones). Needs a "delete + recreate" or a real PATCH-by-external-id path. ~1 day.
- **Multi-calendar selection** — we hardcode `primary`. Users may want to pick which Google calendar(s) to sync.
- **Push direction** — explicitly NOT shipped per client clarification. CRM → Google sync is off by design. The OAuth scopes still include write (`calendar` superset) so re-enabling is a single feature flag.

### How sync handles edge cases

| Scenario | Behavior |
|---|---|
| First connect, no syncToken | Pulls last 30 days of events |
| Sync token expired (Google returns 410) | Treated as cache miss; next sync re-fetches with `timeMin` |
| Event cancelled on Google | Matching CRM row is deleted (`deleted` counter) |
| Event lacks dateTime AND date | Skipped |
| CRM-originated event | Stays local. Never pushed. |
| Already-mirrored Google event | Skipped (dedup via `external_id`) |
| User disconnects | All `source='google'` rows deleted from CRM |

---

## Spec 10.2 — Email "Send from CRM"

### What's shipped

- `/lib/email/send.ts` — single `sendEmail(msg)` helper returning either `{ sent: true, provider: "resend" }` or `{ sent: false, fallback: "mailto", reason }`
- `buildMailtoUrl(msg)` — same-shape helper for the fallback path
- DocumentDrawerPanel's `sendEmail()` already routed through this — Resend when connected, mailto when not. **No UX regression** when Resend isn't configured.

### Two-gate check

The send happens via Resend only when BOTH are true:

1. `RESEND_API_KEY` + `RESEND_FROM_EMAIL` env vars are set on the server
2. The user has the `email-resend` integration in `connected` state on the integrations page

If either is missing → fall through to mailto.

### Required env vars

```
RESEND_API_KEY=re_...
RESEND_FROM_EMAIL=no-reply@yourdomain.com
```

Setup:
1. Sign up at resend.com
2. Verify a sending domain (SPF + DKIM DNS records they provide)
3. Create API key in Resend dashboard → API Keys → Create
4. Add to `.env.local`, restart Next.js

### What "from address" gets used

Whatever `RESEND_FROM_EMAIL` is. We don't try to spoof the user's address (would fail DMARC). The `replyTo` field can be set to the user's email so replies come back to them — UI hook for this is a follow-up.

### What's NOT shipped yet

- **Gmail/Outlook OAuth** — send-AS-the-user using their personal email. Requires per-user OAuth tokens, Google verification (for production app status), and a separate token refresh path. ~2 weeks of work. Big UX win for "real sales emails" but big infra cost.
- **Delivery + open tracking UI** — Resend webhooks provide `email.delivered`, `email.opened`, `email.bounced` events. Wiring these into the CRM's activity log is the natural next step.
- **Template management** — current path always sends plain text. A UI for HTML templates with variable substitution (`{{recipientName}}` etc) is needed for marketing-style use.
- **Bulk send** — looping `sendEmail` works but Resend has a `batch` endpoint that's more efficient for >10 sends.

---

## Migration order

Both features use the existing `user_integrations` table created by
`20260608140000_user_integrations.sql`. No new migrations needed.
Run `next dev` after setting env vars.
