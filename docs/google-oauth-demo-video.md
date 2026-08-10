# Google OAuth verification — demo video + reply

Response plan for the reviewer email of **7 Aug 2026**, which asked for a
re-submitted demo video plus test credentials.

The reviewer wants three things on camera:

1. The end-to-end flow **including the OAuth grant**, and **every** consent
   workflow the app has — not just one.
2. The **complete consent screen**, listing **exactly** the scopes under review,
   with the language toggle (bottom-left) set to **English**.
3. App functionality that actually **uses** each of the four scopes:
   `gmail.send`, `calendar.events`, `calendar.calendarlist`, `tasks`.

Point 3 is the one that fails quietly: a scope with nothing to show is a scope
the reviewer will ask you to drop.

---

## Blockers — fix these BEFORE recording

### B1. There is a second, orphaned consent workflow. Delete it.

`/api/integrations/gmail/connect` builds its own consent URL with
`gmail.send openid email` (`buildGmailAuthUrl`, `src/lib/gmail/client.ts:28`),
with a matching `/api/integrations/gmail/callback`.

Nothing in the UI links to either. The unified Google connect already mirrors
its tokens onto the `gmail` integration row
(`src/app/api/integrations/google-calendar/callback/route.ts:82-95`), which is
what the broadcast worker reads — so the orphan grants nothing that isn't
already granted.

It still matters, because the reviewer's own wording is *"if there are multiple
OAuth consent workflows, you must demonstrate each of these methods in your
video."* Leaving a live second consent endpoint in the app is either an
undemonstrated workflow or an extra thing to film.

Delete the two route files and `buildGmailAuthUrl`. **Keep the rest of
`src/lib/gmail/client.ts`** — `ensureGmailAccessToken` and the `messages.send`
path are what actually send mail.

### B2. RESOLVED — SSO lives in its own Google project

Confirmed: Google sign-in (Supabase, `src/app/(auth)/login/page.tsx:52`,
`openid email profile`) is a **separate Google Cloud project** from the
integration client (`GOOGLE_CLIENT_ID`).

That is the right split, and it settles the question in our favour: the project
under review now contains **exactly one** consent workflow — the optional
integration connect — so "demonstrate each of these methods" is a single
screen. It also permanently insulates sign-in from this project's publishing
status; a Testing-mode 100-user cap can never lock users out of the app.

Consequences for the submission:

- **Do not film the Google sign-in consent screen.** It belongs to a different
  project, shows a different client, and lists scopes that are not under review.
  Putting it in the video invites the reviewer to ask what the second app is.
- **Sign in with the test email and password instead** (the credentials you're
  handing over anyway). See shot 2.
- **Disclose the other project in one sentence** in the reply, so nothing looks
  concealed if they poke at the login page. Draft wording is below.

One hygiene item now that there are two consent screens: keep their branding
identical — same app name, same logo, same support email, same privacy and
terms URLs. A user who sees "Label" at sign-in and something else at connect
reads it as a phishing step, and reviewers notice brand drift too.

### B3. The consent screen must be in English

`buildGoogleAuthUrl` doesn't set `hl`, so the consent screen follows the
recording account's Google language. Don't hardcode `hl=en` — Hebrew users
should keep a Hebrew consent screen. Instead set the **recording account's**
Google language to English (myaccount.google.com → Personal info → Language)
before filming. No code change.

### B4. The app UI is Hebrew, the reviewer is not

Don't translate the app. Add **English captions on screen** at each step
("Step 3 — user grants consent", "Step 5 — event created in CRM appears in
Google Calendar"), and repeat the same steps in the reply email as written
navigation instructions. The reviewer is matching your claims to pixels; make
that matching cheap.

### B5. The `calendar.calendarlist` justification describes a picker that doesn't exist

The submitted text says the user *"picks which ones to sync"*
(`docs/google-oauth-scope-justification.md:63`). In shipped code,
`listGoogleCalendarList` (`src/lib/google-calendar/client.ts:338`) is called by
the sync action to fan out over **every** calendar. There is no picker.

What is genuinely demonstrable, and enough to justify the scope:

- **`calendarList.list`** — the synced Google calendars appear by name and
  colour in the CRM's calendar sidebar.
- **`calendarList.patch`** — renaming or recolouring a calendar in the CRM
  writes back to Google (`src/app/dashboard/calendar/actions.ts:189-194`).

A video that contradicts the written justification is a rejection on its own.
Amend the justification wording to describe list + write-back, or ship the
picker. Amending is the cheaper of the two.

### B6. `gmail.send` — decide the broadcast story now

This is the highest-risk item in the whole submission.

The submitted justification says: *"Every message is composed by the user in the
CRM and sent as a direct result of them pressing Send. We do not send
unsolicited or automated mail on the user's behalf"*
(`docs/google-oauth-scope-justification.md:176`).

But the scope comment in code says the grant exists so *"a single connect powers
email broadcasts"* (`src/lib/google-calendar/client.ts:50-51`), and
`BroadcastView` is a bulk-send screen over a contact list, with no unsubscribe
handling anywhere in the send path — the Terms page pushes removal-request
obligations onto the CRM customer instead (`src/app/(legal)/terms/page.tsx:89`).

You cannot both hide the broadcast screen (the reviewer asked for *all* points
of integration) and keep that sentence. Pick one:

- **Recommended — split the transports.** Route broadcast through Resend
  (already wired, `src/lib/email/send.ts`) and keep `gmail.send` for 1:1 sends
  from a client/document screen. Then the justification sentence stays true, the
  video shows a single composed message, and you're clear of Gmail's bulk-mail
  policy and its ~500/day consumer send cap.
- **Alternative — keep it and rewrite the justification** to describe the
  broadcast honestly: user-composed, sent to the user's own CRM contacts, on an
  explicit press of Send. Expect follow-up questions about consent and
  unsubscribe, and add a `List-Unsubscribe` header before submitting.

### B7. The test account must have no blockers — including your own paywall

Google says to strip phone verification and payment walls. For this app the
in-house one matters more: `billingGateError()` gates the calendar mutations
the video depends on (`src/app/dashboard/calendar/actions.ts:185-186`). If the
reviewer's account hits the paywall halfway through, the review fails.

Before replying, confirm on the test account: email/password login works with no
2FA, no trial expiry inside the review window, and the billing gate passes for
calendar writes, task writes, and email send.

---

## Shot list

Target 3–5 minutes. Unlisted YouTube. One continuous take per section — never
cut during a consent screen; reviewers read that as concealment.

| # | Shot | Proves |
|---|---|---|
| 1 | `uselabel.io` homepage → what the product is (5s) | App identity matches the verified domain |
| 2 | `/login` → sign in with the **test email and password** → land on `/dashboard`. Do not use "Sign in with Google" (B2) | The reviewer can reproduce this with the credentials supplied |
| 3 | `/dashboard/integrations` → Google tile → Connect | Entry point is user-initiated, from Settings → Integrations, as claimed |
| 4 | **Full consent screen, unscrolled then scrolled**, English toggle visible bottom-left, all four scopes readable | The core requirement. Do not speed this up |
| 5 | Redirect back → "Connected to `<address>`" | Post-grant state |
| 6 | `/dashboard/calendar` → Google events now present; sidebar lists each Google calendar by name and colour | `calendar.calendarlist` (list) |
| 7 | Rename or recolour a calendar in the CRM → cut to Google Calendar showing the same change | `calendar.calendarlist` (patch) |
| 8 | Create an event against a client → show it in Google Calendar → edit the time → show update → delete → show removal | `calendar.events` (insert / patch / delete) |
| 9 | Create a task in the CRM → show it in Google Tasks → complete it in Google → show it completed in the CRM | `tasks` |
| 10 | Compose a message to a client and press Send → show it arriving, and in the account's Gmail **Sent** folder | `gmail.send` |
| 11 | `/dashboard/integrations` → Disconnect → tokens cleared, Google events gone | Revocation path — reviewers look for this |

Shot 10 depends on the B6 decision: 1:1 send if you split transports, the
broadcast screen if you don't. Whichever ships, film that one.

---

## Reply email — draft

Reply on the existing thread. Fill the bracketed fields.

> Hello,
>
> Thank you for the guidance. We have recorded a new demo video that covers all
> of the requested items.
>
> **Demo video:** [unlisted YouTube link]
>
> The video shows, in order: the app homepage; signing in with the test account;
> the user-initiated Google connection from Settings → Integrations; the complete
> OAuth consent screen with the language set to English, showing exactly the four
> scopes under review; each feature that uses those scopes; and disconnecting the
> integration.
>
> **Scopes and where each appears in the video:**
>
> - `https://www.googleapis.com/auth/calendar.events` — [mm:ss] creating,
>   editing and deleting a client meeting in the CRM, each change reflected in
>   Google Calendar.
> - `https://www.googleapis.com/auth/calendar.calendarlist` — [mm:ss] the user's
>   Google calendars listed by name and colour in the CRM, and [mm:ss] a rename
>   in the CRM written back to Google.
> - `https://www.googleapis.com/auth/tasks` — [mm:ss] a task created in the CRM
>   appearing in Google Tasks, and completing it in Google marking it done in the
>   CRM.
> - `https://www.googleapis.com/auth/gmail.send` — [mm:ss] the user composing a
>   message to a client and pressing Send, and the message appearing in their
>   Gmail Sent folder.
>
> **OAuth consent workflows:** this project has exactly one — the optional Google
> integration, shown in full at [mm:ss]. It is the only place in the app where
> any of the four scopes above is requested, and it is reached only when the user
> chooses to connect from Settings → Integrations.
>
> For completeness: our login page also offers "Sign in with Google", which runs
> on a **separate OAuth client in a separate Google Cloud project**. It requests
> only the basic `openid`, `email` and `profile` scopes, requests none of the
> scopes under review here, and is not part of this verification request. We
> signed in with an email and password in the video so the recording shows only
> the consent screen relevant to this submission.
>
> **Test credentials**
>
> - URL: https://www.uselabel.io/login
> - Email: [address]
> - Password: [password]
>
> The account has no two-factor authentication, no phone verification, no payment
> requirement and no trial expiry. A Google account for testing the integration
> is also available on request, or the reviewer may connect any Google account.
>
> **Step-by-step navigation**
>
> The interface is in Hebrew; English captions are included in the video at each
> step, and the paths below are stable.
>
> 1. Sign in at https://www.uselabel.io/login with the credentials above.
> 2. Go to https://www.uselabel.io/dashboard/integrations and open the Google
>    tile, then press Connect. Complete the Google consent screen.
> 3. Go to https://www.uselabel.io/dashboard/calendar. Your Google calendars are
>    listed in the right-hand sidebar; your Google events appear in the grid.
> 4. Create an event from the calendar grid, then check the same account's Google
>    Calendar to see it. Edit and delete it to see those changes propagate.
> 5. Rename a calendar in the sidebar and check the name in Google Calendar.
> 6. Create a task; check the same account's Google Tasks.
> 7. [Send path per B6 decision.]
> 8. Return to Settings → Integrations and press Disconnect to revoke.
>
> Our use and transfer of information received from Google APIs adheres to the
> Google API Services User Data Policy, including the Limited Use requirements.
>
> Please let us know if anything further is needed.
>
> [Name]
> Label — https://www.uselabel.io
