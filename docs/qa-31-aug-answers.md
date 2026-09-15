# Label — Development Review & Fixes: implementation status and answers

**In response to:** "Label – Development Review & Fixes", Weekly Dev Meeting, 31 August
**Date:** 2026-09-01

Section numbers below match the numbering in the client's document. Note that
the source document skips items **3 and 4** — it goes from "2. Packages /
Pricing" straight to "5. Verification Email". If two items were lost in the page
break, please resend them.

---

## Status by item

| # | Item | Status |
|---|---|---|
| 1 | AI Chat / Accessibility overlap | Done |
| 2 | Packages on the landing page | Done |
| 5 | Spam-folder notice on verification | Done |
| 6 | More industry options | Done |
| 7 | Onboarding integration flow + skip logic | Done — root cause was not the Skip button |
| 8 | Tutorial appears only once | Code fixed; **needs a database migration on live** |
| 9 | Create additional teams (max 10) | Done |
| 10 | Each team = separate company / CRM | Already the architecture; verified |
| 11 | Billing per team | Already the architecture; one latent bug fixed |
| 12 | Disconnect WhatsApp with confirmation | Done |
| 13 | Automatic WhatsApp history sync | Done |
| 14 | WhatsApp groups + filter | Done |
| 15 | Voice messages | Done, with one browser caveat below |
| 16 | Emoji picker | Done |
| 17 | Attachments and message types | Done for send + display; see the matrix below |
| 18 | Favourite chats | Done |
| 19 | Match WhatsApp contacts by phone | Done |
| 20 | Open CRM contact from WhatsApp | Done |
| 21 | Contact status in the header | Done |
| 22 | Contact tasks in the header | Done, with one deviation noted |
| 23 | Header CRM summary | Done |
| 24 | Add new CRM contact from WhatsApp | Done |
| 25 | Responsive / mobile | Done for the screens this work touched |

---

## Notes on specific items

### 1 — the two widgets were on the same pixel

Both were pinned to bottom-left at a 20px offset: the AI assistant button by
our own code, and the Negishot accessibility toolbar by an override we apply
into its shadow root.

They are stacked vertically now, with the accessibility toolbar keeping the
corner. That direction matters: the toolbar is a compliance surface that must
stay reachable, and putting the assistant ABOVE it means the chat panel — which
opens upward — can never cover it. The reverse arrangement looked tidier and
failed exactly there.

Worth knowing for QA: the accessibility widget is licensed per-domain and is
gated on an environment variable, so it does not render on localhost or on an
unauthorised host. This can only be verified on production.

### 2 — the landing page was a full pricing revision behind

The landing page showed התחלה ₪0 / צמיחה ₪49.9 / מתקדם ₪89.9, including a free
tier that no longer exists. The application showed בסיסי ₪79 / צמיחה ₪129 /
מתקדם ₪199.

The fix was not to retype the new numbers on the landing page — two
hand-maintained lists will drift again. The landing page now reads the same
package catalogue the in-app package screen reads, so they cannot disagree. The
per-seat line (+₪29/month) and the fair-use footnote travel with them.

### 7 — the Skip button was working; the router was not

This is worth reading, because the reported symptom pointed somewhere else.

Skipping the Excel import already did the right thing: both skip and complete
run the same path, which ends at the integrations step. The problem was that
finishing the import step sets `onboarding_completed = true`, and the router
redirects an already-onboarded user away from any onboarding screen that is not
explicitly allowed through. `/onboarding/integrations` was not on that list.

So **nobody was reaching the integrations step at all** — not just people who
skipped the import — and the plan step behind it was equally unreachable. One
missing entry in one list, with no error and nothing in the logs.

Separately, and as the client suggested, the three integrations now appear on
**one screen** instead of as three sequential sub-steps. Each can be connected
independently, and one button skips the whole screen.

### 8 — the tutorial needs a migration applied to live

The code was already correct: tutorial state is stored per user on the
`profiles` table, and both "completed" and "do not show again" are saved.

The replay happens because the two columns that hold that state
(`walkthrough_state`, `walkthroughs_disabled`) come from migration
`20260825120000_plan_entitlements_and_seats.sql`, which has not been applied to
the live database. Reading a column that does not exist returns an error, the
old code ignored the error, and "no state" reads as "this user has never seen
the tutorial" — on every login, forever.

Two changes:

1. That read now fails closed. A read error means "assume they have seen it",
   because a missed tutorial is a far smaller problem than a nagging one.
2. **The migration still needs to be pushed.** Until it is, plan quotas are also
   not enforced and seat counts read as 1. This is a deployment step, not a code
   change.

### 11 — a latent bug that would have switched the paywall off

The architecture already supports "1 team = 1 company = 1 CRM = 1 subscription":
`billing_subscriptions` is keyed by team, and access is resolved per team, so a
newly created company is paywalled until it buys its own subscription.

One thing would have broken that. The switch that turns the paywall on read
"is Tranzila configured?", from when Tranzila was the only provider. The moment
a deploy runs Stripe without Tranzila keys, that check returns false and **the
paywall silently switches off for every customer**. It now follows whichever
provider is actually active. There is a regression test.

### 15 — voice messages, and the one caveat

Recording and sending work from the composer.

The caveat is the audio container. WhatsApp voice notes are OGG/Opus, and
browsers disagree about what they can record: Firefox produces OGG/Opus, while
Chrome and Safari produce WebM or MP4. We request OGG first and fall back to the
browser's default; on the server, a voice send that WAHA rejects is retried as a
file attachment.

**Practical effect:** the recording always arrives and always plays. On Firefox
it arrives as a true push-to-talk bubble. On Chrome and Safari it arrives as an
audio attachment. Making every browser produce a real PTT note requires
server-side transcoding (ffmpeg alongside the WAHA container) — a deployment
change, not a code change. Say the word and we will scope it.

### 17 — inbound media now renders

Worth flagging as a bug fix rather than a feature: inbound images, files and
voice notes were being *stored* but displayed as a bare `[image]` placeholder,
because WAHA serves media behind a server-wide admin key that must never reach a
browser. Media is now proxied through the application under the viewer's own
session, so attachments in both directions are visible.

### 22 — one deviation, deliberate

The task count in the WhatsApp header is clickable and opens the CRM's existing
contact drawer, scrolled to that contact's task list.

The document asks for "the existing tasks drawer". The CRM's task drawer opens
**one** task, and a contact with three open tasks has no single task to open.
The contact drawer already contains that contact's task list as one of its
sections, so this reuses the CRM's own UI and gets the user one click from the
WhatsApp header to the tasks — without inventing a second, WhatsApp-only panel.
Happy to change it if you would rather see a list-style panel.

---

## Answers to the technical questions

**1. Can WhatsApp groups be retrieved and displayed with the current integration?**
Yes, and they now are. Groups were supported by the API all along — our own code
was discarding them, in two places, because the CRM maps a conversation to one
contact. They are stored and shown, with the All | Private | Groups filter, and
group messages are attributed to the individual who sent them.

One deliberate limitation: a group is never matched to a CRM contact. A group id
looks like `<creator>-<timestamp>@g.us`, which parses into a plausible-looking
phone number belonging to whoever created the group. Storing that would attach an
entire group thread to one member's contact record.

**2. Can we send voice messages?**
Yes — see the caveat in §15 above about the audio container.

**3. Can we send images?**
Yes. Implemented, with an optional caption.

**4. Can we send documents/files?**
Yes. Implemented. Limit 16MB per file (WhatsApp allows 100MB for documents; we
cap lower because attachments are sent inline through two hops).

**5. Can we support WhatsApp polls?**
Not implemented, and not confirmed. Polls exist in the WhatsApp Web protocol,
but we have not verified them against the GOWS engine we run. This one needs a
short spike before we promise it — treat it as "probably possible", not "yes".

**6. Which additional WhatsApp message types can we support?**

| Feature | Status |
|---|---|
| Text | Supported now |
| Emoji | Supported now |
| Images | Supported now |
| Documents / files | Supported now |
| Voice notes | Supported now (container caveat, §15) |
| Video | Received and displayed; sending goes through the file path |
| Delivery / read receipts | Supported now |
| Location, contact cards | Possible with development |
| Reactions | Possible with development |
| Reply / quote a message | Possible with development |
| Edit / delete a sent message | Possible with development |
| Typing indicators | Possible with development |
| Polls | Needs verification against our engine |
| Full historical import | **Limited by WhatsApp itself** — see below |
| Guaranteed delivery / SLA | **Not available** from any unofficial provider |

**7. Can WhatsApp history synchronization run automatically when the WhatsApp screen is opened?**
Yes, and it does now, with a visible "מסנכרן היסטוריית שיחות…" indicator.

One thing to know about how it is built. Opening a screen is not a rare event —
people tab back, navigate between modules, refresh, open a second window — and
each import walks up to 100 conversations through our WhatsApp server. Wiring it
straight to the screen opening would point a denial-of-service at our own
infrastructure, multiplied by every member of a shared workspace. So a sync that
ran in the last five minutes is skipped, and two tabs cannot start one at the
same time. Live messages arrive over the webhook within seconds regardless; the
import exists to close gaps, not to deliver ordinary traffic.

Update (Dev Corrections 8, §13.3): the manual "סנכרון עכשיו" button was removed — sync is automatic only, and it re-runs (still throttled) when you return to the tab.

**Please set expectations with the end customer on one point:** WhatsApp itself
limits what a newly linked device receives. "All history, forever, in the CRM"
is not deliverable by any provider. We import recent history and everything from
the connection onward.

**8. Is the current system architecture ready to support multiple fully separated teams/companies?**
Yes. This was already the case before this round of work, and it is enforced by
the database rather than by application code: every business table carries a
`team_id` and is filtered by row-level security, settings are one row per team,
and contacts, tasks, projects, documents, integrations and WhatsApp
conversations are all team-scoped.

What was missing was only the ability to *create* a second one. That now exists
in the team switcher ("חברה חדשה"), capped at 10 owned companies by a database
constraint rather than by a UI check.

One known limitation, unchanged and deliberate: Google Calendar sync stays
per-user, because a Google account belongs to a person rather than to a company.

**9. Can every team have its own independent Stripe subscription?**
Yes. Subscriptions are keyed by team, so a second company starts with no
subscription and is paywalled until it buys one. The create-company dialog says
so before the user commits, because a surprise second charge becomes a support
ticket.

See §11 above for the one bug we found in this area and fixed.

**10. Are there any technical/API limitations we should consider before implementing the requested WhatsApp features?**

Four, in order of how much they matter:

1. **Ban risk.** This is an unofficial integration. Customer numbers can be
   banned, and bulk sending is the top trigger. It is the customer's own number
   and their own business, but it is our reputation and our support burden. This
   is a business decision that should be recorded in writing, not a technical
   one.
2. **No SLA, from anyone.** There is no guaranteed delivery and no support
   contract behind any unofficial WhatsApp provider.
3. **Protocol changes break everything.** When WhatsApp changes the protocol,
   the integration is down until the upstream library ships a fix. This has
   happened to every unofficial client.
4. **One session per number.** WhatsApp binds a session to one linked device, so
   "two agents on one number" is something we build in the CRM on top of a single
   session — which we have: the inbox is team-scoped, and every member of the
   workspace sees the same conversations.

**11. Do leads from the Facebook integration arrive on LIVE?**
**This needs checking against production before we answer.**

The lead pipeline was fixed on 2026-08-10 (four separate silent failures), but
one part of that fix is a migration —
`20260810120000_contacts_status_configurable.sql` — which we cannot confirm has
been applied to live. It removes an obsolete database constraint on contact
status.

Until it is applied, any team that renamed its first contact status cannot save
**any** contact, Facebook leads included. If leads are still not arriving, this
is the first thing to check.

---

## Deployment steps required

Code alone does not finish items 8 and 11. Three migrations need to be applied:

| Migration | Unblocks |
|---|---|
| `20260825120000_plan_entitlements_and_seats.sql` | §8 tutorial state; also plan quotas and seat counts |
| `20260901120000_multi_team_creation.sql` | §9 create additional companies, 10-company cap |
| `20260901130000_whatsapp_inbox_features.sql` | §13 §14 §18 §19 — sync state, groups, favourites, contact matching |

Please also confirm whether `20260810120000_contacts_status_configurable.sql`
has already been applied, for technical question 11.
