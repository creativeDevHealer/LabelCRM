# End-to-end test: Make webhook events + Meta Pixel/CAPI events

One sitting, ~45 min. Covers all 3 webhook events (and all 5 `payment_type` /
`reason` variants) plus every Pixel event, in a single funnel run.

Active payment provider is **Tranzila** (the plan page calls
`createHostedFieldsCheckoutAction`). The hosted-fields path routes through
`applyTranzilaCheckoutResult`, which is where the marketing webhook fires — so
this plan exercises the real production code path, not a side branch.

---

## 0. Setup (before the session)

**Env** — staging or prod, whichever the client will watch:

```
TRANZILA_CHARGE_AMOUNT_OVERRIDE=1     # ₪1 real charges instead of full price
TRANZILA_TRIAL_ENABLED=true
TRANZILA_TRIAL_DAYS=30
MAKE_SUBSCRIBE_WEBHOOK_URL=https://hook.eu1.make.com/6hj8md2sq8qcjrib4ms1ddyfwalthh1l
META_TEST_EVENT_CODE=TEST12345        # from Events Manager → Test Events
```

`META_TEST_EVENT_CODE` is the one that makes this practical: without it, server
(CAPI) events only surface in aggregate ~20 min later. With it they appear in
Test Events live, next to the browser events, so dedup is visible in real time.
**Unset it again when testing is done** — test-coded events are excluded from
optimisation.

**Three windows open:**
1. Make.com scenario → *Run once* (listening)
2. Events Manager → your pixel → **Test Events** tab
3. Chrome with the **Meta Pixel Helper** extension

**Have ready:** a real card (charges are ₪1, refundable), a fresh email, and
Supabase SQL editor access.

---

## 1. `trial_started` + the whole browser funnel

Sign up from scratch in a clean browser profile, landing on a UTM'd URL so
attribution is exercised too:

```
https://www.uselabel.io/?utm_source=test&utm_medium=manual&utm_campaign=e2e
```

Walk: landing → signup → OTP → onboarding → plan → pay.

| Step | Expect in Pixel Helper / Test Events |
|---|---|
| Landing | `PageView` |
| Signup page | `ViewContent` |
| After OTP verify | `CompleteRegistration` |
| Plan page + "pay" | `InitiateCheckout` (browser **and** server, same event id → deduped) |
| Payment approved | `Subscribe` (value 0 — trial, no money yet) |

**Make should receive:** `event: "trial_started"`, `plan_type: "trial"`,
`trial_ends_at` ~30 days out, plus email/name/phone/company.

**Also verify attribution stuck:** in Supabase, the row's `attribution` jsonb
should carry `utm_source: "test"` etc. If those are empty, the landing-cookie
fix isn't deployed.

---

## 2. `subscription_paid` → `trial_conversion`

Push the trial's end date into the past, then run the charge cron by hand:

```sql
update billing_subscriptions
set trial_ends_at = now() - interval '1 day'
where user_id = '<user-id>';
```

```bash
curl -H "Authorization: Bearer $CRON_SECRET" \
  https://www.uselabel.io/api/cron/charge-tranzila
```

**Make:** `subscription_paid`, `payment_type: "trial_conversion"`, ₪1.
**Events Manager:** `InitialPayment`.

---

## 3. `subscription_paid` → `renewal`

Same user, now a paid sub whose period has lapsed:

```sql
update billing_subscriptions
set expires_at = now() - interval '1 day', trial_active = false
where user_id = '<user-id>';
```

Re-run the same cron call.

**Make:** `subscription_paid`, `payment_type: "renewal"`.
**Events Manager:** `Purchase`.

---

## 4. `subscription_paid` → `initial`

Set `TRANZILA_TRIAL_ENABLED=false`, redeploy, and sign up a **second** fresh
account. Pays immediately, no trial.

**Make:** `subscription_paid`, `payment_type: "initial"`.
**Events Manager:** `Subscribe` **and** `InitialPayment` together (an upfront
checkout takes the money now, so both fire).

---

## 5. `subscription_stopped` → `canceled_by_user`

Dashboard → Settings → Billing → cancel the subscription.

**Make:** `subscription_stopped`, `reason: "canceled_by_user"`,
`access_until` = the paid-through date (cancelling stops the *next* charge; it
does not revoke access immediately).

No Meta event — cancellation isn't a conversion.

---

## 6. `subscription_stopped` → `payment_failed`

The stopped event fires only once the dunning grace window is **exhausted**
(`MAX_CHARGE_RETRIES = 3`), so pre-load the retry counter to 2 — otherwise the
cron just records a retry and stays quiet, which is correct behaviour but looks
like nothing happened.

```sql
update billing_subscriptions
set tranzila_token   = 'invalid-token-for-testing',
    charge_retry_count = 2,
    expires_at       = now() - interval '1 day',
    will_renew       = true,
    trial_active     = false
where user_id = '<user-id>';
```

Re-run the cron call.

**Make:** `subscription_stopped`, `reason: "payment_failed"`, `detail` = the
Tranzila decline code.
**Also expect:** the dunning email to that user, and access revoked
(`access_level: "inactive"`).

---

## Coverage checklist

| Webhook event | Variant | Step |
|---|---|---|
| `trial_started` | — | 1 |
| `subscription_paid` | `initial` | 4 |
| `subscription_paid` | `trial_conversion` | 2 |
| `subscription_paid` | `renewal` | 3 |
| `subscription_stopped` | `canceled_by_user` | 5 |
| `subscription_stopped` | `payment_failed` | 6 |

| Meta event | Step |
|---|---|
| `PageView` | 1 |
| `ViewContent` | 1 |
| `CompleteRegistration` | 1 |
| `InitiateCheckout` | 1 |
| `Subscribe` | 1 (trial, value 0) + 4 (paid) |
| `InitialPayment` | 2 + 4 |
| `Purchase` | 3 |

---

## Afterwards

1. Refund the ₪1 charges in Tranzila.
2. Unset `META_TEST_EVENT_CODE`.
3. Restore `TRANZILA_CHARGE_AMOUNT_OVERRIDE` and `TRANZILA_TRIAL_ENABLED`.
4. Delete the two test accounts.

## Notes

- Renewals run in production via `/api/cron/daily-maintenance` (03:00 daily),
  which calls `charge-tranzila` internally — Vercel Hobby caps cron jobs, hence
  the indirection. Calling `charge-tranzila` directly, as above, is the same
  code path.
- The cron is idempotent per row: once charged, `expires_at` moves forward and
  the row stops matching the query. Re-running is safe.
- Webhook delivery is best-effort by design — a Make outage can never fail a
  payment. If an event is missing from Make but the charge succeeded, check the
  server logs for `[subscribe-webhook]` warnings.
