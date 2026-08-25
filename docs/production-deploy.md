# Going to production — ordered runbook

Written 2026-07-31, covering everything currently sitting unreleased: the WAHA
WhatsApp backend, the narrowed Google OAuth scopes, the privacy-policy Google
section, and the UTM-in-webhook fix.

**Order matters.** Several steps break if done out of sequence — each one below
says what happens if you skip ahead.

---

## 0. Before you start

You need:

- A **VPS with Docker** for WAHA (Hetzner CX22 ~€4/mo is plenty to start).
  It cannot run on Vercel — WAHA holds long-lived WebSocket connections to
  WhatsApp, which serverless can't do.
- A **subdomain** for it, e.g. `waha.uselabel.io`, with an A record to the VPS.
- Access to: Supabase project, Vercel project settings, DNS.

Nothing here is reversible-by-accident, but §2 (database) is the only step that
changes shared state before code ships. Everything else is additive.

---

## 1. Commit and review the branch

There are ~25 changed/new files, including a **deletion** (`src/lib/greenapi/`).
Sanity-check locally first:

```bash
npm run typecheck && npm run lint && npm test
```

All three must pass (115 tests). Then commit — do **not** push to production yet.

---

## 2. Apply database migrations

```bash
supabase db push
```

Two pending migrations:

| Migration | What breaks without it |
|---|---|
| `20260724120000_meta_tracking_attribution.sql` | Checkout fails — the code writes an `attribution` column that doesn't exist |
| `20260731120000_whatsapp_messages.sql` | WhatsApp inbox 500s; every inbound message errors in the webhook |

**Do this before deploying the app.** Deployed code expects both tables/columns.
The reverse order gives you a window where checkout is broken in production.

Verify:

```sql
select column_name from information_schema.columns
 where table_name = 'tranzila_checkout_sessions' and column_name = 'attribution';
select table_name from information_schema.tables
 where table_name in ('whatsapp_chats','whatsapp_messages');
```

Three rows back = good.

---

## 3. Stand up the WAHA server

> Full walkthrough — server hardening, Docker, Caddy, firewall, backups —
> in **docs/waha-vps-setup.md**. Summary below.

On the VPS:

```bash
mkdir -p /opt/labelcrm && cd /opt/labelcrm
# copy docker-compose.yml from this repo
cat > .env <<'EOF'
WAHA_PORT=3000
WAHA_API_KEY=2717a06fb4df6366ed5d2cdcec650d94fa97cf93bce00f2e
WAHA_DASHBOARD_ENABLED=false
EOF
docker compose up -d waha
docker compose logs -f waha     # expect "WAHA is running"
```

### TLS in front of it

WAHA speaks plain HTTP and has no TLS of its own — without a proxy the API key
travels in clear. Caddy is the shortest path:

```caddy
waha.uselabel.io {
    reverse_proxy localhost:3000
}
```

Caddy obtains the certificate automatically. Then confirm from your laptop:

```bash
curl -s -o /dev/null -w "%{http_code}\n" \
  -H "X-Api-Key: 2717a06fb4df6366ed5d2cdcec650d94fa97cf93bce00f2e" \
  https://waha.uselabel.io/api/sessions
```

`200` = ready. `401` = key mismatch. Anything else = proxy/DNS.

### Lock the port down

Only Vercel needs to reach WAHA. The API key is an **admin credential for every
tenant session** — anyone holding it can read and send on all of them.

```bash
ufw allow 443/tcp && ufw allow 22/tcp && ufw deny 3000/tcp && ufw enable
```

### Optional but recommended: hashed key

So the plaintext isn't sitting in the server's environment. The app keeps
sending the plain value; only the server changes:

```
WAHA_API_KEY=sha512:281af04465750599cd5670ffe26cd63fe9ce311145f8c291d53055309424d1fbd8cc816e8b1ac4d561500bd9164023ec0ef9bd23ed5dea430b1c23e54ce343c9
```

---

## 4. Set Vercel environment variables

Project → Settings → Environment Variables → **Production**.

New:

```
WAHA_BASE_URL=https://waha.uselabel.io
WAHA_API_KEY=2717a06fb4df6366ed5d2cdcec650d94fa97cf93bce00f2e
WAHA_WEBHOOK_URL=https://www.uselabel.io/api/webhooks/waha
WAHA_WEBHOOK_SECRET=87dc89c8397fa1ca51dc54d7f3c1381d63cc0cf4602629266625d50cb19d854c
FB_LOGIN_CONFIG_ID=4579508165602072
```

⚠️ **Do not copy the local values.** `.env` here points at
`http://localhost:3001` and `host.docker.internal` — on Vercel, `localhost` is
the serverless function itself, so WhatsApp would fail with a confusing
"server unavailable".

Confirm these are already set, since the release depends on them:
`NEXT_PUBLIC_SITE_URL` (must be `https://www.uselabel.io`), `CRON_SECRET`,
`SUPABASE_SERVICE_ROLE_KEY`, `NEXT_PUBLIC_META_PIXEL_ID`,
`META_CAPI_ACCESS_TOKEN`, `GOOGLE_CLIENT_ID/SECRET`, `FB_APP_ID/SECRET`.

Leave `META_TEST_EVENT_CODE` **unset** in production — test-coded events are
excluded from ad optimisation.

Accessibility widget (works only on the authorised domain):

```
NEXT_PUBLIC_ACCESSIBILITY_WIDGET_CODE=NGS_499E005168D5
```

---

## 5. Deploy the app

Push to `master`. Vercel builds and deploys.

`vercel.json` now declares a **4th cron** (`/api/cron/waha-health`, every 15
min). Vercel Hobby caps cron count and frequency — the existing `broadcasts`
cron already runs `* * * * *`, so you're on Pro and this is fine, but if the
deploy complains about cron limits, that's the cause.

---

## 6. Verify, in this order

Each check gates the next — a failure here is cheaper than a customer finding it.

**a. App is up**

```bash
curl -s -o /dev/null -w "%{http_code}\n" https://www.uselabel.io/
```

**b. Privacy policy carries the Google section** (Google's reviewer will look):

```bash
curl -s https://www.uselabel.io/privacy | grep -c "Limited Use requirements"
```
Expect `≥1`.

**c. Legal pages reachable logged-out**: `/accessibility`, `/terms`, `/privacy`
all return 200, not a redirect to `/login`.

**d. WhatsApp connect** — Dashboard → Integrations → WhatsApp → *חבר WhatsApp*.
A QR should appear within a few seconds. Scan it from WhatsApp → Settings →
Linked Devices. Status flips to **מחובר**.

*If the QR never appears:* WAHA isn't reachable from Vercel — recheck
`WAHA_BASE_URL` and the firewall.

**e. Inbound message** — send a WhatsApp from another phone to the connected
number. It should appear in Dashboard → וואטסאפ within ~5s.

*If it doesn't:* the webhook isn't landing. Check
`docker compose logs waha` for delivery errors, and confirm
`WAHA_WEBHOOK_URL` is the public HTTPS URL.

**f. Reply** — send from the inbox. It should appear in the thread immediately
and arrive on the phone.

**g. Health cron**

```bash
curl -H "Authorization: Bearer $CRON_SECRET" \
  https://www.uselabel.io/api/cron/waha-health
```
Expect `{"ok":true,"server":{"up":true},...}`.

**h. UTM attribution** — open
`https://www.uselabel.io/?utm_source=deploytest&utm_medium=manual`, complete a
signup + checkout, and confirm the Make webhook payload carries
`utm_source: "deploytest"`. This is the fix that was silently broken; it's worth
proving once.

---

## 7. Post-deploy, not blocking

- **Google OAuth**: paste the short-form justification from
  `docs/google-oauth-scope-justification.md` and set the console scope list to
  exactly the six we request. Do this **after** deploying, so a reviewer testing
  the live app sees the narrowed scopes rather than the old full-calendar one.
- **Facebook**: test the connect flow now that `FB_LOGIN_CONFIG_ID` is set. If
  the consent screen lists the four page permissions, it's fixed.
- **Legal pages**: still carry placeholders (`—`) for company registration
  number, address, and the accessibility coordinator's name and phone. Fill
  `src/lib/legal/company.ts` when the client sends them.
- **Negishot panel**: set the accessibility-statement URL to
  `https://www.uselabel.io/accessibility` and raise the widget size from
  `tiny` — 36px is small for a control the regulations expect to be obvious.

---

## Rollback

| Problem | Action |
|---|---|
| WhatsApp misbehaving | Unset `WAHA_BASE_URL` in Vercel and redeploy. WhatsApp disables cleanly — broadcasts refuse to start with a clear message. Nothing else is affected. |
| App-level regression | Vercel → Deployments → promote the previous build. |
| Bad migration | Both are additive (new tables + a nullable column). Rolling back code does not require rolling back the database. |

There is **no fallback WhatsApp provider** — Green API was removed. Unsetting
`WAHA_BASE_URL` turns WhatsApp off rather than routing it elsewhere.

---

## Ongoing

- **Back up the `waha-sessions` volume.** It holds every customer's WhatsApp
  pairing. Lose it and all of them must re-scan a QR.
- **Watch `/api/cron/waha-health`** — its response body is an ops view of every
  session. `needsUser` counts customers who must re-scan.
- **Capacity**: GOWS handles ~100 sessions on 4 CPU / 8 GB. Plan sharding
  before ~500 (`docs/whatsapp-api-feasibility.md` §5) — WAHA is stateful, so
  two instances behind a round-robin balancer will break sessions.
- **Pinned image** (`gows-2026.7.2`). Bump deliberately and re-test the connect
  flow after; WhatsApp protocol changes are the usual cause of breakage.
