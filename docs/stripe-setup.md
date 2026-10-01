# Stripe setup — Dev Corrections §1

Stripe replaces Tranzila as the payment provider. The code is merged and inert:
until `STRIPE_SECRET_KEY` is set, `activePaymentProvider()` keeps returning the
existing provider and nothing about the app changes. That is deliberate — §1
notes the account is still being established, and the alternative was leaving
the branch unmerged for weeks.

> A local `.env.stripe.example` holds the same variable list in copy-paste form.
> It is untracked, because this repo ignores all `.env*` files — including
> `.env.example`. This document is the tracked copy.

## What Ron needs to provide

1. Access to the Stripe account (US company, Delaware EIN).
2. Nothing else. The integration can run without a pre-built price book.

## Cutover, in order

### 1. Keys

```
STRIPE_SECRET_KEY=sk_live_...
STRIPE_WEBHOOK_SECRET=whsec_...
```

The moment `STRIPE_SECRET_KEY` is present, **new** checkouts go to Stripe.
Existing Tranzila/PayPlus subscriptions keep renewing on their own cron until
they lapse or the customer re-subscribes; nothing is migrated behind anyone's
back, and no saved card moves between providers.

### 2. Webhook endpoint

Add in the Stripe dashboard:

- **URL** `https://<your-domain>/api/billing/stripe/webhook`
- **Events**
  - `checkout.session.completed`
  - `customer.subscription.created`
  - `customer.subscription.updated`
  - `customer.subscription.deleted`
  - `invoice.paid`
  - `invoice.payment_failed`

Copy the signing secret into `STRIPE_WEBHOOK_SECRET`. **Without it the endpoint
refuses every request** (503/400, never 200). The events it processes grant and
revoke paid access, so an unverified one is an access-control hole, not a
configuration inconvenience.

Locally: `stripe listen --forward-to localhost:3000/api/billing/stripe/webhook`.

### 3. Migrations

```
supabase/migrations/20260825120000_plan_entitlements_and_seats.sql
supabase/migrations/20260825130000_stripe_billing.sql
```

Both need pushing before the first Stripe checkout — the second adds the
`stripe_customer_id` / `stripe_subscription_id` columns the webhook writes to.

### 4. Prices (optional)

Without any `STRIPE_PRICE_*` variables the integration builds equivalent prices
inline from `BILLING_PLANS` on each checkout. That works, but every checkout
mints an anonymous price, which groups poorly in Stripe's revenue reporting.

To use real Price objects, create them as **recurring, ILS**:

| Plan | Monthly | Env |
|------|---------|-----|
| בסיסי | ₪79 | `STRIPE_PRICE_BASIC_MONTHLY` |
| צמיחה | ₪129 | `STRIPE_PRICE_GROWTH_MONTHLY` |
| מתקדם | ₪199 | `STRIPE_PRICE_ADVANCED_MONTHLY` |
| משתמש פעיל נוסף | ₪29 | `STRIPE_PRICE_SEAT_MONTHLY` |

Yearly equivalents use the `_YEARLY` suffix. The yearly figure is
`monthly × 12 × 0.6` (the existing 40% annual discount), seats included — see
the note in `lib/entitlements/seats.ts` on why seats are discounted too.

### 5. Billing portal

Configure the portal in the Stripe dashboard with **payment methods and invoice
history enabled, and cancellation DISABLED**. §13 requires our own survey and
retention offer before a cancellation, so the cancel button stays in Label. If
the portal is left with cancellation on, customers can bypass the §13/§15 flow
entirely and the retention funnel goes dark.

### 6. Rollback

```
PAYMENT_PROVIDER=tranzila
```

Forces the provider regardless of which keys are present. Also useful for a
staged cutover: Stripe on staging, Tranzila still on production.

### 7. Apple Pay and Google Pay (Spec 8 §3.1)

The payment dialog opens compact: Apple Pay and/or Google Pay where the
device supports them, plus a "תשלום בכרטיס אשראי" button that expands the
card form. Link, PayPal, Amazon Pay and Klarna are switched off in code
(`StripeCheckoutDialog.tsx`). A device with no wallet goes straight to the
card form, which is by design, not a missing button.

A wallet button appears only when **all** of these hold:

- **The domain is registered.** Stripe Dashboard → Settings → [Payment method
  domains](https://dashboard.stripe.com/settings/payment_method_domains). Every
  host that shows the dialog needs its own entry: `uselabel.io`,
  `www.uselabel.io`, and any staging host. Vercel preview URLs change per
  deployment, so test wallets on a stable alias (e.g. a `staging.` subdomain)
  rather than registering each preview. Registering in live mode also
  registers the domain in sandboxes; locally, use an HTTPS tunnel (ngrok).
- **Apple Pay / Google Pay are enabled** under Settings → Payment methods.
- **The page is HTTPS** and the browser/device offers the wallet: Safari (or
  another browser on iOS 16+) with a card in Apple Wallet for Apple Pay, or
  Chrome with a card saved to the Google account for Google Pay.

**The domain-association file is not needed for Stripe.** Current Stripe docs
(checked 2026-09-15) make registration on the Payment method domains page
the whole step, and Stripe runs Apple's merchant validation itself. Older
Stripe guides asked you to host a file at
`/.well-known/apple-developer-merchantid-domain-association`. Ignore that.

That path already exists here: `next.config.ts` rewrites it to
`/api/apple-pay-domain-association`, which serves
`APPLE_PAY_DOMAIN_ASSOCIATION`. It was built for **PayPlus's** Apple Pay
bridge and must stay while PayPlus subscribers remain. A domain can serve only
one file at that path, so **do not paste a Stripe file into that env var**. It
would break PayPlus's Apple Pay and gain nothing for Stripe. Once PayPlus is
retired, the env var and the route can go.

**Checking registration from a terminal** (read-only). Run it with the key the
site actually uses. A domain registered in live mode also shows up here with a
test key:

```
curl https://api.stripe.com/v1/payment_method_domains -u sk_live_...:
```

Every host must be listed with `apple_pay.status` and `google_pay.status`
`active`. On 2026-09-30 the account behind our test key listed only Stripe's own
`js.stripe.com` / `checkout.stripe.com`, so no wallet button could render on
uselabel.io. That is what Ron reported as "Apple Pay / Google Pay broken".

Testing: Apple Pay with test keys needs a real card in Wallet (Stripe's test
cards cannot be added to Wallet). Stripe's
[wallet test page](https://docs.stripe.com/testing/wallets) explains why a
button is not showing on a given device.

### 8. The post-onboarding trial (Dev Corrections (10) §1–§3)

Onboarding no longer offers a plan choice. Its last step (and the dashboard
wall, for an owner who has never had a trial) sells one thing: a 30-day trial
of **בסיסי, billed yearly** — ₪568.80/year (₪47.40/month), taken from
`BILLING_PLANS` via `lib/billing/trial-offer.ts`. The popup is
`TrialCheckoutDialog`:

- **No email or phone fields.** The session's Customer already carries the
  account's email and phone (`ensureStripeCustomer` fills them in on older
  Customers that lack them), so Stripe never asks, and receipts go there.
  Do not add Stripe.js `defaultValues.email` "to be safe": with a Customer
  email already on the session, Stripe throws an IntegrationError and the form
  never loads.
- **Wallets are tabs** of the Payment Element (card, Apple Pay, Google Pay),
  and one CTA confirms whichever is selected. Wallet tabs need the same domain
  registration as §7 above and only render on devices that have the wallet.
- **Keep `STRIPE_TRIAL_DAYS` unset (or 30).** The popup reads the real trial
  length from the session, but the paywall's headline says 30 in words.
- **The business name under the card form** ("By signing up, you authorise
  <name> to charge you…") is the Stripe account's **public business name**
  (Settings → Business → Public details). In the current test account it
  reads "Evolize digital solutions, LLC"; set it to what customers should see.
- **The trial is once per person.** Stripe trials now record the same
  `billing_trial_grants` row as Tranzila/PayPlus, and a trial checkout is
  refused for someone who already has one.

## How the subscription is shaped (§1.6, §12)

§1.6 requires the Stripe subscription to reflect the plan, the number of active
seats, and changes to that number. It is modelled as a **two-item
subscription**:

```
item[0]  plan price   quantity 1
item[1]  seat price   quantity = extra active users (active − 1)
```

The seat item is omitted entirely for a workspace of one, so a solo customer's
invoice carries no `0 × ₪29` line.

Seat changes are a quantity update with `proration_behavior:
"create_prorations"`, which is §12's "Stripe quantity/proration should
preferably be used for billing changes during the month" — a user added on the
28th is charged for three days, not a month. `syncSeatsAction` fires after every
roster mutation and returns early when the count has not moved.

Plan and cadence travel in the subscription's **metadata**, not in the price
ids: the inline-price mode mints an anonymous price per checkout, so the id
carries no plan information. `readSubscription` reads metadata for exactly this
reason.

## Things worth knowing

- **`past_due` and `unpaid` keep access.** Stripe is still retrying the card;
  cutting someone off on the first failed charge would undo the dunning grace
  the legacy flow gives them. Access ends at `canceled`.
- **The success redirect reconciles optimistically.** The webhook is the
  authority and writes the same state — `persistSubscription` writes current
  truth rather than a delta, so doing it twice is safe. Without the optimistic
  path the customer lands back on the paywall they just paid to clear.
- **The webhook always re-fetches the subscription** rather than trusting the
  event's embedded copy. Stripe redelivers out of order under retry, and a
  delayed `subscription.updated` would otherwise resurrect a cancelled one.
- **A subscription with no `team_id` metadata is logged and skipped**, never
  guessed at. Writing it to the wrong team would hand paid access to someone
  who did not pay.

## Verifying end to end

1. `ENTITLEMENTS_ENFORCE=true BILLING_ENFORCE=true` on a test deploy.
2. Sign up → onboarding → the plan step should redirect to Stripe Checkout.
   Note it will NOT be in Hebrew: Stripe Checkout has no `he` locale, so we
   send `locale: "auto"` and the page follows the customer's browser language.
3. Pay with `4242 4242 4242 4242`. You should land on `/dashboard` with the
   celebration dialog, not the paywall.
4. Settings → billing: plan name, price, next charge date, and the seat note.
5. Add a second active user in ניהול משתמשים. Stripe should show a prorated
   seat line and the billing tab should show `₪129 + 1 × ₪29`.
6. Cancel: the §13 survey must appear, then the §15 free-month offer, and only
   then `cancel_at_period_end` on the Stripe subscription.
7. Cancel again on the same account — the offer must NOT reappear (§16).
