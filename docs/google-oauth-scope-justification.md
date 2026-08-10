# Google OAuth verification — scope justification

Paste-ready text for the Google Cloud Console → OAuth consent screen →
**Scope justification** field, plus the supporting notes reviewers look for.

**Context:** the 30 Jul 2026 rejection was *"The provided justification does not
sufficiently explain why the requested OAuth scopes are necessary."* — a wording
failure, not a scope-list failure.

Per Google's [Requesting Minimum Scopes](https://support.google.com/cloud/answer/13807380)
page (the one the rejection's "Learn more" links to), the justification must
explain **why** each scope is necessary and **what** the data is used for, with
"a rationale specific to the Google API you are requesting". Their own example is
a single sentence per scope:

> "My app will use https://www.googleapis.com/auth/calendar to show a user's
> Google calendar data on the scheduling screen of my app, so that users can
> manage their schedules through my app and sync the changes with their Google
> calendar."

Google states they favour **structured and minimalistic** justifications, so use
the short form below first. The long form underneath is backup detail if a
reviewer asks a follow-up — don't paste both.

We also narrowed the scope list first (see bottom), because a justification is
much easier to accept when nothing on the list is over-broad.

---

## Scope list (must match the code exactly)

| Scope | Tier |
|---|---|
| `https://www.googleapis.com/auth/calendar.events` | Sensitive |
| `https://www.googleapis.com/auth/calendar.calendarlist` | Sensitive |
| `https://www.googleapis.com/auth/tasks` | Sensitive |
| `https://www.googleapis.com/auth/gmail.send` | Sensitive |
| `openid` | Basic |
| `email` | Basic |

Delete anything else still listed in the console.

---

## Short form — paste this (matches Google's own example pattern)

> Label is a CRM for small businesses. The Google integration is optional, is
> started by the user from Settings → Integrations, and can be disconnected there
> at any time. Each scope below maps to one shipped feature.
>
> **calendar.events** — Label will use
> `https://www.googleapis.com/auth/calendar.events` to read, create, update and
> delete calendar events (`events.list`, `insert`, `patch`, `delete`, `watch`),
> so that a meeting booked against a client in the CRM appears in the user's
> Google Calendar and a meeting created in Google Calendar appears in the CRM.
> `calendar.events.readonly` is insufficient because the user must be able to
> book and reschedule meetings from the CRM. We do not request the full
> `.../auth/calendar` scope, as we never create or delete calendars and never
> change sharing permissions.
>
> **calendar.calendarlist** — Label will use
> `https://www.googleapis.com/auth/calendar.calendarlist` to list the user's
> calendars (`calendarList.list`) so they can choose which ones to sync, and to
> write back a calendar's name and colour (`calendarList.patch`) when the user
> renames or recolours it inside Label. `calendar.calendarlist.readonly` is
> insufficient because it cannot perform that write-back.
>
> **tasks** — Label will use `https://www.googleapis.com/auth/tasks` to read,
> create, update and delete tasks (`tasklists.list`, `tasks.list`, `insert`,
> `patch`, `delete`), so that a to-do created against a client in the CRM syncs
> with Google Tasks and completing it in either place marks it done in both.
> `tasks.readonly` is insufficient because sync would then be one-directional.
>
> **gmail.send** — Label will use
> `https://www.googleapis.com/auth/gmail.send` to send messages the user composes
> in the CRM (`messages.send` only), so that quotes, documents for signature and
> messages to selected contacts are sent from the user's own address and appear
> in their Sent folder. This is the narrowest Gmail scope that can send; it grants
> no ability to read, search, modify or delete mail. We do not request
> `gmail.readonly`, `gmail.modify`, `gmail.compose`, `gmail.insert`,
> `gmail.settings.sharing` or `https://mail.google.com/`.
>
> **openid, email** — used only to display which Google account is connected and
> to attach the tokens to the correct integration record.
>
> Google user data is used solely to operate these features. It is never sold,
> never used for advertising, and never used to train AI models. Our use and
> transfer of information received from Google APIs adheres to the Google API
> Services User Data Policy, including the Limited Use requirements
> (https://www.uselabel.io/privacy).

---

## Long form — backup detail only

> **About the app**
>
> Label is a CRM for small businesses in Israel. Users manage clients, deals,
> tasks and appointments in one place. The Google integration exists so a user's
> existing Google Calendar, Google Tasks and Gmail continue to work as their
> single source of truth instead of being duplicated inside the CRM. The
> integration is optional, is initiated by the user from Settings → Integrations,
> and can be disconnected at any time from the same screen.
>
> Every scope below is used by a shipped, user-visible feature. We request no
> scope we do not call.
>
> ---
>
> **1. `https://www.googleapis.com/auth/calendar.events` — two-way appointment sync**
>
> Label shows a calendar of client meetings. A user schedules a meeting from a
> client's record in the CRM and it appears in their Google Calendar; a meeting
> they create in Google Calendar appears in the CRM against the right client.
> Editing or cancelling in either place updates the other.
>
> API methods used: `events.list` (import existing appointments, with sync
> tokens for incremental updates), `events.insert` (meeting booked in the CRM),
> `events.patch` (time or details changed in the CRM), `events.delete` (meeting
> cancelled in the CRM), and `events.watch` (push notifications so a change made
> in Google Calendar is reflected in the CRM without polling).
>
> Why not narrower: `calendar.events.readonly` cannot create or update events, so
> booking a meeting from a client record — the core of the feature — would be
> impossible. We deliberately do **not** request the full `.../auth/calendar`
> scope, because we never create or delete calendars and never modify sharing
> permissions.
>
> ---
>
> **2. `https://www.googleapis.com/auth/calendar.calendarlist` — choosing which calendars sync**
>
> On connecting, the user is shown a list of their Google calendars and picks
> which ones to sync (for example: sync "Work", ignore "Family"). Without this,
> we would have to sync every calendar the user has, which is both worse for
> privacy and worse for the user.
>
> The write half is used for one narrow purpose: when a user renames a synced
> calendar or changes its colour inside Label, we push that back so the two stay
> visually consistent.
>
> API methods used: `calendarList.list` (present the picker) and
> `calendarList.patch` (write back `summaryOverride` and `backgroundColor`).
>
> Why not narrower: `calendar.calendarlist.readonly` covers the picker but not the
> rename/colour write-back. This scope grants only subscription-list access — it
> does not permit reading or writing event content on its own.
>
> ---
>
> **3. `https://www.googleapis.com/auth/tasks` — task sync**
>
> Label's task list syncs with Google Tasks, so a to-do created against a client
> in the CRM appears in Google Tasks and vice versa, and completing it in either
> place marks it done in both. Google Tasks is a separate API from Calendar, so
> Calendar scopes do not cover it.
>
> API methods used: `tasklists.list` (let the user choose a target list),
> `tasks.list` (import), `tasks.insert` (task created in the CRM),
> `tasks.patch` (edited or completed), `tasks.delete` (deleted).
>
> Why not narrower: `tasks.readonly` cannot create, complete or delete tasks, so
> sync would be one-directional and the feature would not work.
>
> ---
>
> **4. `https://www.googleapis.com/auth/gmail.send` — sending email the user composes**
>
> Label lets a user email a client — a quote, a document to sign, or a message to
> a selected group of contacts — from their own Gmail address, so the client sees
> it from a familiar sender rather than a no-reply address, and the sent copy
> lands in the user's own Sent folder.
>
> API method used: `messages.send`, and only that. Every message is composed by
> the user in the CRM and sent as a direct result of them pressing Send. We do not
> send unsolicited or automated mail on the user's behalf.
>
> Why not narrower: `gmail.send` is already the narrowest Gmail scope that can
> send. It grants no ability to read, search, modify, label or delete any message
> in the mailbox. We specifically do **not** request `gmail.readonly`,
> `gmail.modify`, `gmail.compose`, `gmail.insert`, `gmail.settings.sharing`, or
> `https://mail.google.com/`, because no feature needs them.
>
> ---
>
> **5. `openid` and `email` — identifying the connected account**
>
> After connecting, the CRM shows which Google account is linked ("Connected to
> name@example.com") so a user with several accounts can confirm they linked the
> right one, and so we can attach the tokens to the correct integration record.
> No profile data beyond the email address is stored.
>
> ---
>
> **Data handling**
>
> Calendar events, tasks and the connected email address are stored only to
> operate the sync described above, in a database isolated per customer. Google
> user data is never sold, never used for advertising, never used to train any
> model, and is not shared with third parties. Disconnecting the integration in
> Settings → Integrations deletes the stored tokens and synced Google data.
> Tokens are held server-side only and are never exposed to the browser.

---

## Where this goes

The rejection's **Update** link opens the scope-justification field directly.
Otherwise: Google Cloud Console → APIs & Services → OAuth consent screen →
Data Access, where each sensitive scope carries a justification.

Google's guidance also says you can **reply directly to the email from the OAuth
verification team** with the added context. If a reviewer has already emailed
about this app, replying on that thread is usually faster than editing the field
and waiting for a fresh review pass.

## Other verification requirements — NOT what this rejection asked for

This rejection is only about the justification wording. These are separate parts
of OAuth verification that may or may not have already been satisfied; listing
them so they aren't a surprise later, not because this notice requested them:

- **Privacy policy** on the verified domain, reachable without login, carrying the
  Limited Use commitment. Live at `https://www.uselabel.io/privacy` — the Google
  API Services section was added 31 Jul 2026.
- **Homepage** on the same verified domain explaining what the app does.
- **Domain ownership** verified in Search Console for `uselabel.io`.
- **Demo video** — a distinct item in Google's OAuth reference guides, requested
  for some sensitive/restricted-scope reviews. **The reviewer asked for one on
  7 Aug 2026** — see [google-oauth-demo-video.md](./google-oauth-demo-video.md)
  for the shot list, the blockers to clear before recording, and the reply draft.
  Note that doc's B5 and B6: the `calendar.calendarlist` and `gmail.send`
  justifications below both describe behaviour the shipped app does not match,
  and the video will expose the gap.

---

## Scope reduction applied on our side (2026-07-31)

The code previously requested the **full `.../auth/calendar`** scope. It has been
replaced with `calendar.events` + `calendar.calendarlist`, which is strictly
narrower — the full scope additionally grants creating and deleting entire
calendars and editing sharing ACLs, neither of which the app does.

This matters for review: "Request minimum scopes" is the check that failed, and
the full calendar scope was the weakest item on the list. The console list must
now be updated to match, or the mismatch itself becomes a rejection reason.

Existing connected users are unaffected — their tokens carry the broader grant,
which is a superset of what the code calls.
