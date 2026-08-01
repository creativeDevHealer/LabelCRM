# WAHA setup — running WhatsApp locally and in production

WAHA is the self-hosted WhatsApp backend behind the CRM's WhatsApp integration.
It is a **separate service**, not part of the Next app — it holds long-lived
WebSocket connections to WhatsApp, which a serverless deploy can't do. The
config lives in this repo (`docker-compose.yml`), so running it is one command.

## Local

Prerequisite: **Docker Desktop** (not currently installed on this machine —
https://www.docker.com/products/docker-desktop/).

```bash
npm run waha:up       # start
npm run waha:logs     # follow logs
npm run waha:status   # health
npm run waha:down     # stop (sessions survive in the volume)
```

Everything it needs is already in `.env`. Then:

1. `npm run dev`
2. Dashboard → Integrations → **WhatsApp (WAHA)** → *חבר WhatsApp*
3. Scan the QR from WhatsApp → Settings → Linked Devices → Link a device
4. Status flips to **מחובר**, and the number is usable from the Broadcast screen

WAHA's own dashboard is at http://localhost:3001/dashboard (`admin` /
`labelcrm-dev`) if you want to inspect sessions by hand.

### Two local-only gotchas

- **Port 3001, not 3000** — Next dev owns 3000. Override with `WAHA_PORT`.
- **Webhooks need `host.docker.internal`** — inside the container `localhost`
  is the container itself, so `WAHA_WEBHOOK_URL` points at
  `http://host.docker.internal:3000/api/webhooks/waha`. Works on Docker Desktop
  (Windows/macOS); on Linux add
  `extra_hosts: ["host.docker.internal:host-gateway"]` to the compose service.

Even with webhooks broken, the connect flow still works — the QR panel polls
every 3s, so scanning flips it to connected. Only push `session.status` events
are lost.

## Production

The container cannot run on Vercel. It needs a box that keeps a process alive —
any small VPS with Docker (Hetzner, DigitalOcean, Railway, Fly).

1. Put `docker-compose.yml` on the host and set these in the host's env:

   ```
   WAHA_PORT=3000
   WAHA_API_KEY=<the plain key, or the sha512 form below>
   WAHA_DASHBOARD_ENABLED=false
   ```

2. Terminate TLS in front of it (nginx / Caddy / the provider's LB) on e.g.
   `https://waha.uselabel.io`. WAHA has no TLS of its own, and the API key
   would otherwise travel in clear.

3. Point the app at it — in the Vercel environment, not this repo:

   ```
   WAHA_BASE_URL=https://waha.uselabel.io
   WAHA_API_KEY=2717a06fb4df6366ed5d2cdcec650d94fa97cf93bce00f2e
   WAHA_WEBHOOK_URL=https://www.uselabel.io/api/webhooks/waha
   WAHA_WEBHOOK_SECRET=87dc89c8397fa1ca51dc54d7f3c1381d63cc0cf4602629266625d50cb19d854c
   ```

4. **Do not expose the WAHA port publicly** beyond what the app needs. The API
   key is an admin credential for the whole server — it can read and send on
   *every* tenant session. Firewall it to the app's egress, or keep it on a
   private network.

### Hashed API key (recommended in production)

WAHA accepts the key pre-hashed so the plaintext isn't sitting in the server's
environment. The app keeps sending the plain value; only the server changes:

```
WAHA_API_KEY=sha512:281af04465750599cd5670ffe26cd63fe9ce311145f8c291d53055309424d1fbd8cc816e8b1ac4d561500bd9164023ec0ef9bd23ed5dea430b1c23e54ce343c9
```

Regenerate a pair with:

```bash
node -e "const c=require('crypto');const k=c.randomBytes(24).toString('hex');console.log('plain :',k);console.log('sha512:','sha512:'+c.createHash('sha512').update(k).digest('hex'))"
```

## Operating notes

- **The volume is not optional.** `waha-sessions:/app/.sessions` is what keeps
  pairings across restarts. Without it, every restart forces every customer to
  re-scan. Back it up like a database.
- **Sessions are pinned to a server.** WAHA is stateful; a session belongs to
  the instance that holds its socket. Running more than one WAHA behind a plain
  round-robin load balancer will break it. Multi-server needs the sharding
  layer described in `docs/whatsapp-api-feasibility.md` §5.
- **Capacity**: GOWS is roughly 4 CPU / 8 GB for ~100 sessions, 5–8 CPU / 25 GB
  for ~500. Start on one box; shard when approaching those numbers.
- **Upgrades**: the tag is pinned (`gows-2026.7.2`) on purpose. Bump it
  deliberately, and re-test the connect flow after — WhatsApp protocol changes
  are the usual cause of breakage.

## Kill switch

WhatsApp sending goes through one module (`src/lib/whatsapp/provider.ts`). Unset
`WAHA_BASE_URL` and WhatsApp is disabled cleanly — broadcasts on that channel
refuse to start with a clear message instead of failing per-recipient, and
nothing else in the CRM is affected. No code change, no different build.

There is no longer a fallback provider: adding one means adding a branch in that
module, not touching the worker or the UI.

## Production hardening (added 2026-07-31)

WAHA is now the **only** WhatsApp backend — Green API was removed. Unsetting
`WAHA_BASE_URL` no longer falls back to anything; WhatsApp sending is simply
disabled and broadcasts on that channel refuse to start with a clear message.

### Inbound messages

The webhook persists `message` and `message.ack` events into
`whatsapp_chats` / `whatsapp_messages` (migration
`20260731120000_whatsapp_messages.sql`). Notes:

- **Idempotent.** WAHA retries a failed webhook up to 5 times; writes are keyed
  on the WhatsApp message id, so a redelivery is a no-op and never duplicates a
  line or double-counts unread.
- **Service-role writes only.** RLS grants SELECT to the workspace's team and
  no INSERT to anyone — nothing in the UI can forge an inbound message.
- **Group chats are skipped** (`@g.us`). The CRM maps a conversation to a
  contact, and a group has no single counterparty.
- `team_id` is filled by a dedicated trigger that derives it from
  `workspace_user_id`. The shared `fill_team_id()` uses `auth.uid()`, which is
  absent on a service-role webhook write — using it here would leave `team_id`
  null and make every row invisible to RLS.

Run `supabase db push` to apply the migration before deploying.

### Health + auto-recovery

`/api/cron/waha-health` runs every 15 minutes (`vercel.json`) and:

- pings the WAHA server, reporting to Sentry if it's unreachable;
- reconciles each workspace's stored integration state with live session state;
- **restarts** `STOPPED` / `FAILED` sessions — these usually recover unattended;
- **leaves `SCAN_QR_CODE` alone.** Restarting would invalidate a QR the user may
  be looking at. It's flagged `needs_user` instead.

The response body doubles as an ops view — hit it with the `CRON_SECRET` bearer
token to see every session's status at a glance.

Workspace owners get the same picture in-app: `wahaHealthAction()` reports
server reachability and their own session state, and a *נסה שוב* button appears
on a failed session to restart it on demand. That action derives the session
name from the caller's auth, so it can only ever restart their own.
