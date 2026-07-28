# WhatsApp API Feasibility Assessment — WAHA vs. Evolution API

**Prepared for:** Label CRM
**Date:** 2026-07-28
**Status:** Technical investigation. No POC built, as agreed.

---

## 0. Read this first — three things that change the question

**1. We already have WhatsApp in the CRM, and it is neither of these.**
Label currently sends WhatsApp through **Green API** — a *managed, hosted* unofficial provider (`src/lib/greenapi/client.ts`). It is wired into the Broadcast module and is live today. WAHA and Evolution API are both **self-hosted**. So the real decision is not "WAHA or Evolution" — it is:

> Do we take ownership of WhatsApp infrastructure (servers, sessions, uptime, reconnects, 2 a.m. pages), in exchange for removing per-instance vendor fees and unlocking the full feature set?

WAHA vs. Evolution is the *second* question, and it is the easier one.

**2. The WhatsApp Inbox module is scaffolded but switched off.**
`src/app/dashboard/whatsapp/page.tsx` is feature-flagged off (`NEXT_PUBLIC_ENABLE_WHATSAPP`) with a comment saying it is waiting on exactly this backend decision. Neither WAHA nor Evolution gives us that screen — both give us the *plumbing*. **The inbox UI is the single largest line item in this project and is identical in cost regardless of which system we pick.**

**3. Both options carry the same unavoidable risk.**
WAHA and Evolution API are both reverse-engineered WhatsApp Web clients. Both violate WhatsApp's Terms of Service. Both can get a customer's number banned — and bulk campaigns are the highest-risk activity there is. This risk is **not** a differentiator between them, but it must be a conscious, documented business decision. See §11.

---

## 1. WAHA — Summary

Docker-first WhatsApp HTTP API, REST + Swagger + a built-in dashboard. Maintained by **devlikeapro**.

The defining feature is **swappable engines** — the same REST API on top of four different WhatsApp implementations:

| Engine | Under the hood | Notes |
|---|---|---|
| **WEBJS** | Puppeteer + Chromium | Widest feature coverage, heaviest by far |
| **WPP** | Puppeteer + Chromium | Alternative browser engine |
| **NOWEB** | Node WebSocket (Baileys-style) | No browser. Much lighter |
| **GOWS** | Go WebSocket | No browser. Lightest, newest, best long-session stability |

This matters more than it sounds: engine choice is the **cost-per-connection lever**. Chromium-based engines cap out around 50 sessions per server; browserless engines reach ~500.

**Licensing — the headline change.** WAHA used to be freemium (Core free but capped at 1 session and text-only; Plus ~$19/mo for media + unlimited sessions). **As of version 2026.6.1 this ended.** Per the official docs: *"all features that used to be in WAHA Plus (unlimited sessions, multimedia messages, all storages, built-in security, and more) are available in WAHA Core — 100% free and open source, for everyone."* There is no separate Plus image. The repo is **Apache-2.0**, clean, no attribution strings attached. Funding is now voluntary ($5/mo Community tier, no perks).

> ⚠️ **Verify before committing.** This change is weeks old. Most comparison articles online still describe WAHA as freemium and are out of date. Before we build, confirm the `LICENSE` file on the exact image tag we intend to run. This is a 10-minute check that de-risks the entire commercial argument.

**Session API** is clean and complete: `POST /api/sessions` (create), `/start`, `/stop`, `/logout`, `DELETE`, `GET` status, and `GET /api/{session}/auth/qr` for the QR. States are explicit — `STOPPED → STARTING → SCAN_QR_CODE → WORKING`, plus `FAILED` and `PASSKEY_REQUIRED`. Sessions auto-restart on worker restart.

**Webhooks are configured per session**, with event filters, **HMAC signing**, retry policy, and custom headers. For a multi-tenant CRM this is a genuine architectural gift — see §8.

---

## 2. Evolution API — Summary

Node.js/TypeScript REST API over WhatsApp, originally derived from CodeChat. Maintained by the **Evolution Foundation** org (recently moved from the `EvolutionAPI` org). Larger community: ~9.1k stars, ~7.0k forks, ~109 open issues.

Two connection paths, and this is its best feature:
- **Baileys** (WhatsApp Web, unofficial) — the free path
- **Meta's official WhatsApp Cloud API** — the compliant path

That dual support is a real strategic hedge: if Label ever moves to the official API, the CRM-side integration layer could survive the transition.

**Stack:** Node 20+, PostgreSQL or MySQL via Prisma, Redis (recommended for session/instance state), and optionally RabbitMQ / Kafka / Amazon SQS / Socket.io for event delivery, plus S3/MinIO for media.

**Multi-tenancy is a first-class concept:** instance = tenant, every table carries an `instanceId` FK, and each instance gets its own API token (`hash`) at creation. Cleanly designed.

**Licensing:** Apache-2.0 **with added brand-protection conditions** — logo/copyright preservation plus a usage-notification requirement. For a **white-label** product this needs a lawyer's eye. It is probably fine, but "probably" is doing work in that sentence, and WAHA has no such clause.

**Bloat note:** the full distribution bundles Typebot, Chatwoot, OpenAI, Dify, Flowise and n8n integrations — none of which we need. The maintainers acknowledge this and ship **Evolution API Lite**, which strips the integrations and S3/audio conversion "for microservice environments where performance and simplicity are key." If we pick Evolution, we should evaluate Lite, not the full image.

---

## 3. Comparison Table

Legend: ✅ Supported · 🟡 Partial · 🔧 Requires custom development · ❌ Not supported

### 3a. Integration & session lifecycle (Brief §1)

| Capability | WAHA | Evolution API |
|---|---|---|
| Create connection via API | ✅ `POST /api/sessions` | ✅ `POST /instance/create` |
| Display QR inside CRM | ✅ `GET /{session}/auth/qr` | ✅ returned on connect |
| Check connection status | ✅ explicit state machine | ✅ instance state |
| Disconnect / reconnect | ✅ start/stop/logout | ✅ logout/restart |
| Delete connection | ✅ `DELETE` | ✅ delete instance |
| Send messages | ✅ | ✅ |
| Receive messages | ✅ webhook | ✅ webhook / WS / queue |
| Receive webhooks | ✅ **per session**, HMAC-signed, retries | 🟡 global + per instance; no built-in HMAC |
| Bind connection → CRM tenant | 🔧 our mapping table | 🔧 our mapping table |
| Many simultaneous sessions | ✅ (engine-dependent) | ✅ |
| Full connect flow without leaving CRM | ✅ | ✅ |

Both cover the required lifecycle fully. **The only meaningful gap is webhook security**, where WAHA ships HMAC signing and Evolution does not.

### 3b. Messaging features (Brief §2)

| Feature | WAHA | Evolution |
|---|---|---|
| Text / images / video / documents | ✅ | ✅ |
| Voice messages | ✅ | ✅ |
| Location, contact cards | ✅ | ✅ |
| Reactions | ✅ | ✅ |
| Reply / quote | ✅ | ✅ |
| Edit / delete messages | ✅ | ✅ |
| Sent / delivered / read status | ✅ | ✅ |
| Typing indicators, presence | ✅ | ✅ |
| Chat sync | ✅ (NOWEB needs Store enabled) | ✅ |
| **History sync** | 🟡 engine-dependent, partial | 🟡 partial |
| Groups + participant management | ✅ | ✅ |
| WhatsApp Status | ✅ | ✅ |
| **Labels / tags** | ✅ (WhatsApp Business labels) | 🟡 |
| Block contacts | ✅ | ✅ |
| Messages from unknown numbers | ✅ | ✅ |
| Send to unsaved numbers | ✅ | ✅ |
| Personal accounts | ✅ | ✅ |
| Business accounts | ✅ | ✅ |
| Linked Devices / multi-device | ✅ | ✅ |
| **Official Cloud API path** | ❌ | ✅ |

**Message-level features are effectively a tie.** Both ride the same underlying WhatsApp Web protocol. Do not choose on this table — choose on operations, licensing, and scale.

Two honest caveats: **history sync is partial in both** (WhatsApp itself limits what a newly linked device receives — expect to backfill only recent history, and treat "full history in the CRM" as not deliverable), and **WAHA's exact feature set varies by engine** — the lightweight engines that scale best are the ones with slightly thinner coverage. Pick the engine once, early, and test against it.

---

## 4. What is *not* possible in either system

Being explicit, because these tend to surface late:

- **Full historical message import.** Partial only. WhatsApp's protocol limits it.
- **Guaranteed delivery.** Neither is an official API; there is no SLA, from anyone, ever.
- **Ban immunity.** No configuration, delay setting, or warm-up removes ban risk.
- **Two CRM users on one WhatsApp number simultaneously, natively.** WhatsApp binds a session to one linked device. Multi-agent shared inbox is something **we build in the CRM** on top of one session — it is CRM work, not API work. (This is exactly what the existing `WhatsAppView.tsx` comments already concluded.)
- **Automatic session migration between servers.** Neither supports it. Sessions are stateful and pinned to a worker.
- **Zero-touch recovery from a WhatsApp protocol change.** When WhatsApp changes the protocol, both break until the upstream library ships a fix. We are downstream of Baileys/whatsmeow in both cases.

---

## 5. Infrastructure & Scale

Published WAHA benchmarks (order-of-magnitude; real numbers vary with message volume and media):

| Engine | Sessions | CPU | RAM |
|---|---|---|---|
| WEBJS (browser) | 50 | ~15 cores | ~20 GB |
| NOWEB | 500 | ~3 cores | ~30 GB |
| GOWS | 100 | ~4 cores | ~8 GB |
| GOWS | 500 | ~5–8 cores | ~25 GB |

The browser-vs-browserless gap is roughly **an order of magnitude in cost per connection.** Any serious plan uses GOWS or NOWEB.

Evolution API publishes no equivalent benchmark table. Community reports put practical density at **50–100 sessions per container before RAM bloat**, which lands it in the same class as WAHA's NOWEB — unsurprising, since both are Node + Baileys. WAHA's GOWS engine has no Evolution equivalent, and that is WAHA's structural cost advantage at scale.

**Estimated infrastructure (self-hosted, browserless engine):**

| Active connections | Shape | Est. monthly |
|---|---|---|
| **50** | 1 app server (4–8 vCPU / 16 GB), managed Postgres, S3 bucket, basic monitoring | **~$60–120** |
| **500** | 2–3 workers (8 vCPU / 32 GB), Postgres w/ backups, Redis, S3, LB, monitoring | **~$250–500** |
| **5,000** | 10–15 sharded workers, HA Postgres, Redis, object storage, LB, full observability, on-call | **~$2,000–4,000** |
| **5,000+** | Multi-region, dedicated infra owner | Infra cost stops being the constraint — see note |

Required either way: PostgreSQL, object storage for media, Redis (Evolution: recommended; WAHA: for scale), SSL, load balancer, backups, monitoring, logs, and separate staging/production.

> **Note on 5,000.** At that scale the binding constraint is not servers — it is **ban rate and operational load**. 5,000 unofficial sessions is a large, permanently fragile estate needing a dedicated owner. If Label genuinely projects that volume, the official WhatsApp Cloud API deserves a fresh economic comparison, and Evolution's dual-path support becomes a real asset.

**Scaling model — both are stateful, neither is a stateless service you can put behind a round-robin LB.**

- **WAHA:** documented application-level sharding. We run N instances, keep a worker↔session mapping table, and route each request to the worker holding that session (sticky). WAHA is explicit that it does not do this for us: *"WAHA is not stateless… it has a runtime state — the connection to WhatsApp."*
- **Evolution:** shared Postgres + `REDIS.SAVE_INSTANCES=true` + `clientName` separation to distribute instances across API servers.

Evolution's approach is slightly more automatic; WAHA's is more explicit. **Both require us to build the routing layer.** Budget for it in Phase 3 either way.

---

## 6. Recovery & Stability

| | WAHA | Evolution |
|---|---|---|
| Survives restart without new QR | ✅ auto-restarts saved sessions | ✅ with persisted creds |
| Survives crash | ✅ if storage configured | ✅ if storage configured |
| Sessions move between servers | ❌ | ❌ |
| Missed webhook handling | ✅ built-in retry policy | 🟡 via RabbitMQ/SQS if configured |
| Unsent messages preserved | 🔧 our queue | 🔧 our queue |
| Survives WhatsApp protocol change | ❌ both — wait for upstream fix |

**Known Evolution failure mode worth naming:** the "thundering herd" — WhatsApp periodically forces mass reconnects; when dozens of instances reconnect at once, CPU spikes and containers have been reported to crash, taking down every tenant on that box. Mitigable with staggered reconnects and smaller blast radius per container, but it is a real reported production issue and it argues for **more, smaller workers** rather than fewer large ones — in either system.

---

## 7. Security & Tenant Isolation

Both isolate cleanly at the instance/session level. Differences:

| | WAHA | Evolution |
|---|---|---|
| Per-tenant credential | Per-session config | Per-instance token (`hash`) |
| **Webhook authenticity** | ✅ **HMAC signing built in** | 🔧 we implement it |
| Global admin key that sees all tenants | Yes — guard it | Yes — guard it |
| Tenant data separation | Per session | `instanceId` FK on every table |

**This is where WAHA earns its recommendation.** Per-session webhooks with HMAC signing map exactly onto our tenant model: each customer's session posts to its own URL with its own secret, and we verify the signature before trusting the payload. With Evolution we would write that verification layer ourselves — not hard, but it is security-critical code we would own and have to get right.

In both cases we must: never expose the global API key to the browser, store per-tenant tokens encrypted, scope every CRM query by tenant (our existing `team_id` RLS model already does this), log without message bodies, and delete sessions + media on customer offboarding.

---

## 8. Dependencies — who and what we depend on

| | WAHA | Evolution API |
|---|---|---|
| Maintainer | devlikeapro — **effectively one primary maintainer** | Evolution Foundation — org-backed |
| Open source | Yes, Apache-2.0, no strings | Yes, Apache-2.0 **+ brand/attribution conditions** |
| Paid components | **None (as of 2026.6.1)** | None |
| Community size | ~7.1k stars, ~444 open issues | ~9.1k stars, ~109 open issues |
| Depends on WhatsApp Web | Yes | Yes |
| Underlying library | Baileys-style / whatsmeow / Puppeteer | Baileys |
| Official Cloud API path | No | **Yes** |
| We own sessions & data | Yes | Yes |
| Vendor lock-in | Low | Low |

**Bus factor is WAHA's main weakness and Evolution's main advantage.** WAHA leans heavily on one maintainer. That is a genuine risk — and it is materially reduced by three facts: the code is Apache-2.0, we self-host, and we hold our own session data. If the project stalls, we fork or migrate; we are never locked out of our own connections.

**Mitigation that makes this decision cheap to reverse:** we already have the right pattern in the codebase. `src/lib/greenapi/client.ts` exposes a narrow interface (`getInstanceState`, `getQrCode`, `sendWhatsAppMessage`) and the broadcast worker only talks to that interface. **Generalise it into a `WhatsAppProvider` interface with WAHA / Evolution / Green API implementations behind it.** Cost: a few extra hours now. Benefit: switching providers later becomes a contained change instead of a rewrite. I recommend this regardless of which system is chosen.

---

## 9. Development Estimates

Ranges for one experienced full-stack developer. **Roughly 85–90% of this work is identical for either system** — it is CRM-side work. The system choice moves the total by maybe 10–20 hours, not by hundreds.

### Phase 1 — Connection, messaging, webhooks

| Item | Hours |
|---|---|
| Infrastructure setup (Docker, Postgres, S3, SSL, monitoring, staging) | 16–24 |
| Provider adapter + session lifecycle wrapper | 20–30 |
| QR connect flow in CRM (scaffold exists) | 12–20 |
| Inbound webhook receiver, signature verification, tenant routing | 24–36 |
| Message persistence + schema (threads, messages, media) | 20–30 |
| **Inbox UI — the big one** (currently a scaffold only) | 40–60 |
| Testing & hardening | 16–24 |
| **Phase 1 total** | **~150–225 h** |

### Phase 2 — Bulk messaging & scheduling

We are **not** starting from zero. The Broadcast module already has batching, configurable inter-batch delay, stop, failure tracking, and a cron-driven worker (`src/lib/broadcast/worker.ts`).

Still missing against the brief: future scheduling, campaign start time, random delays, hourly/daily caps, allowed sending windows, automatic quiet-hours pause, pause/resume, retry after failure, per-recipient delivery status, duplicate prevention, multi-day distribution, sending from multiple numbers, auto-stop on high failure rate.

| Item | Hours |
|---|---|
| Scheduling, windows, quiet hours, rate caps | 20–30 |
| Random/adaptive delays, multi-number rotation | 12–20 |
| Pause / resume / retry / duplicate prevention | 16–24 |
| Per-recipient status tracking + reporting UI | 20–30 |
| Auto-stop on failure-rate threshold | 6–10 |
| **Phase 2 total** | **~75–115 h** |

> **Every one of these belongs in the CRM, not the WhatsApp system.** Neither WAHA nor Evolution provides campaign scheduling, quiet hours, or rate limiting. Do not let either product's feature list suggest otherwise — this is our code either way.

### Phase 3 — Scale-out

| Item | Hours |
|---|---|
| Multi-server sharding + worker↔session routing | 24–40 |
| Load balancer, sticky routing, health checks | 12–20 |
| Monitoring, alerting, dashboards | 16–24 |
| Failure recovery, reconnect storms, redundancy | 16–24 |
| **Phase 3 total** | **~70–110 h** |

**Total: ~295–450 hours** across all three phases. Phase 1 alone gets a working product.

**Ongoing maintenance: ~8–16 h/month** — version upgrades, session babysitting, ban handling, protocol-break firefighting. This is the cost people forget. Self-hosting an unofficial WhatsApp API is a permanent, recurring commitment, not a one-time build.

---

## 10. Recommendation

### ✅ Proceed with **WAHA**, using the **GOWS** (or NOWEB) engine.

Judged against the four factors the brief specifies:

**1. End-user experience — tie.** Both deliver the exact flow requested: click Connect → QR in the CRM → scan → auto-activate → status visible → send/receive in-app → clear reconnect prompt on drop. Neither requires the user to touch anything technical. Full white-label is achievable in both, with WAHA slightly ahead because its Apache-2.0 licence carries no branding conditions.

**2. Development time and cost — near tie, slight edge WAHA.** ~85–90% of the work is CRM-side and identical. WAHA's edge: cleaner API surface, no unused integration bloat, per-session webhooks with HMAC signing already built (saves us writing security-critical verification code).

**3. Future scalability — WAHA, decisively.** The GOWS engine has no Evolution equivalent, and browserless-Go is the single biggest lever on cost-per-connection. WAHA also publishes real benchmarks and a documented sharding pattern; Evolution leaves us to discover its limits in production.

**4. Long-term operating cost — WAHA.** Higher session density per server means a materially cheaper estate at 500+ connections, and there is now no licence cost on either side.

**The tie-breaker that changed since most public comparisons were written:** WAHA's paywall is gone as of 2026.6.1. Nearly every "WAHA vs Evolution" article still online assumes WAHA charges for multi-session and media — the historical, and entirely reasonable, argument for Evolution. That argument has expired.

### When Evolution API would be the better call

Switch the recommendation if any of these turn out to be true:

- **Official Cloud API is on the roadmap.** Evolution's dual Baileys + Cloud API support is a genuine migration path WAHA does not offer. If compliance is a foreseeable requirement, this outweighs everything above.
- **Single-maintainer risk is unacceptable** to the business as a matter of policy.
- **The 2026.6.1 licence change does not verify** on the tag we intend to run.

### Do this first — in order

1. **Verify the licence** on the current WAHA image tag (~10 minutes). Everything commercial rests on it.
2. **Confirm the ban-risk decision in writing with the client** (§11). This is a business decision, not a technical one, and it must not be made by default.
3. **Build the `WhatsAppProvider` abstraction** before writing provider-specific code. Makes the whole decision reversible.
4. **Run a 2–3 day spike:** stand up WAHA with GOWS, connect two real numbers, send and receive through a webhook into a scratch endpoint, kill the container, confirm sessions restore without a re-scan. That last test is worth more than any comparison table — including this one.
5. Then commit to Phase 1.

---

## 11. Main Risks

| Risk | Severity | Notes |
|---|---|---|
| **WhatsApp bans customer numbers** | 🔴 **High** | Unavoidable in both. Bulk campaigns are the top trigger. Our customers' own numbers get banned — their business, our reputation. |
| **ToS violation** | 🔴 High | Both reverse-engineer WhatsApp Web. Business/legal decision, not a technical one. |
| **WhatsApp protocol change breaks everything** | 🟠 Medium-High | Total outage until upstream patches. Has happened to every unofficial client. |
| **Session instability / reconnect storms** | 🟠 Medium | Evolution has documented crash reports; WAHA's GOWS is reported more stable for long sessions. |
| **Single maintainer (WAHA)** | 🟡 Medium | Mitigated by Apache-2.0 + self-hosting + provider abstraction. |
| **Brand/attribution clause (Evolution)** | 🟡 Low-Medium | Needs legal review for white-label. |
| **Operational burden underestimated** | 🟠 Medium | 8–16 h/month, forever. The most commonly underestimated cost here. |
| **History sync expectations** | 🟡 Low | Partial only. Set expectations with the client **before** the demo, not after. |

**On the ban risk — my recommendation.** Do not treat this as a footnote. Before Phase 1 starts, the client should decide explicitly, in writing, that Label is comfortable operating an unofficial WhatsApp integration for paying customers, knowing their numbers may be banned. The current Green API integration already carries this exposure (the CRM even labels it *"חיבור לא רשמי"* — unofficial connection), so this is not a new risk. But moving to self-hosted bulk campaigns **increases** it, and Label absorbs the support burden when it happens. Practical mitigations — conservative rate limits, randomised delays, quiet hours, number warm-up, hard opt-out handling — are all Phase 2 CRM work and should be treated as **required**, not optional polish.

---

## 12. Confidence & Sources

**High confidence:** licensing terms, API surfaces, architecture, infrastructure dependencies, feature parity — all from official documentation and repositories.

**Medium confidence:** performance benchmarks (WAHA's are published; Evolution's are community-reported), and the infrastructure cost estimates, which assume commodity VPS pricing and will move with provider and region.

**Estimates, not quotes:** development hours are ranges for one experienced developer and assume the existing CRM codebase as of this date. They exclude design, PM, and client-review cycles.

**Flagged for verification:** the WAHA 2026.6.1 licence consolidation is recent, and public comparison articles have not caught up. Confirm against the actual image tag before commercial commitments.

**Sources**
- [WAHA — WAHA Plus / licensing](https://waha.devlike.pro/docs/how-to/waha-plus/)
- [WAHA — Engines](https://waha.devlike.pro/docs/how-to/engines/)
- [WAHA — Sessions API](https://waha.devlike.pro/docs/how-to/sessions/)
- [WAHA — FAQ / hardware requirements](https://waha.devlike.pro/docs/overview/faq/)
- [WAHA — Scaling to 500 sessions](https://dev.to/waha/waha-scaling-how-to-handle-500-whatsapp-sessions-3fie)
- [WAHA — GitHub repository](https://github.com/devlikeapro/waha)
- [Evolution API — GitHub repository](https://github.com/evolution-foundation/evolution-api)
- [Evolution API — Multi-tenant architecture](https://evolutionapi-evolution-api-90.mintlify.app/concepts/multi-tenant)
- [Evolution API Lite](https://github.com/EvolutionAPI/evolution-api-lite)
- [Evolution API — production scaling notes](https://wasenderapi.com/blog/evolution-api-in-production-architecture-guide-for-scaling-multi-tenant-saas)
