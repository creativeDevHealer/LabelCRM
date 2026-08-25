-- ============================================================================
-- Stripe billing — Dev Corrections §1.
--
-- Stripe replaces Tranzila as the payment provider. This migration adds only
-- the identifiers needed to join a Label team to its Stripe objects; the
-- subscription state itself keeps living in the columns that already exist
-- (access_level, is_active, expires_at, seats, ...), so the rest of the app --
-- the paywall, the DAL gate, the entitlement checks -- does not learn that the
-- provider changed.
--
-- No checkout-session table, unlike the Tranzila and PayPlus integrations.
-- Stripe already persists Checkout Sessions and lets us attach metadata to
-- them, so the team/user/plan a session belongs to travels on the session
-- itself. A local mirror would only be a second copy to keep in step.
-- ============================================================================

alter table public.billing_subscriptions
  add column if not exists stripe_customer_id text;

alter table public.billing_subscriptions
  add column if not exists stripe_subscription_id text;

comment on column public.billing_subscriptions.stripe_customer_id is
  'Stripe Customer id. One per TEAM, since the subscription is team-scoped -- '
  'the same person owning two workspaces gets two Stripe customers.';

comment on column public.billing_subscriptions.stripe_subscription_id is
  'Stripe Subscription id. The subscription carries two items: the plan '
  '(quantity 1) and the per-seat add-on (quantity = extra active users), '
  'which is what makes §12 seat changes a native Stripe proration.';

-- The webhook arrives knowing only the Stripe ids, so this is the lookup that
-- turns an event into a team. Unique because two teams sharing a Stripe
-- subscription would make that lookup ambiguous and silently cross-write
-- billing state between workspaces.
create unique index if not exists billing_subscriptions_stripe_sub_idx
  on public.billing_subscriptions (stripe_subscription_id)
  where stripe_subscription_id is not null;

create index if not exists billing_subscriptions_stripe_customer_idx
  on public.billing_subscriptions (stripe_customer_id)
  where stripe_customer_id is not null;

-- `store` is a free-text column with no check constraint, so 'stripe' needs no
-- schema change to become a legal value. Recorded here so the set of values in
-- use is discoverable from the migration history rather than only from code.
comment on column public.billing_subscriptions.store is
  'Payment provider that owns this subscription: tranzila | payplus | stripe.';
