/*
 * Data correction: Stripe trial checkouts logged as paying customers.
 *
 * Until 2026-10-20 the Stripe success-page reconcile logged
 * `subscription_started` for EVERY checkout, free trials included, so the
 * console's funnel showed "הפכו למשלמים" for workspaces that never paid
 * (2 paid of 1 activated — 200%). The code now logs `trial_started` for a
 * trial and `subscription_started` only on the first real charge, from the
 * Stripe webhook (lib/stripe/lifecycle-events.ts). This rewrites the events
 * logged before that.
 *
 * Narrow on purpose:
 *   - only events the old reconcile wrote: Stripe, with its `seats` key (the
 *     webhook's events carry `payment_type` instead and are left alone);
 *   - only when that workspace's trial was still running when the event was
 *     logged, i.e. it recorded a trial start, not a payment.
 *
 * Idempotent: a re-run finds nothing left to change.
 */
update public.analytics_events e
   set event_type = 'trial_started',
       metadata = e.metadata || jsonb_build_object(
         'reclassified_from', 'subscription_started',
         'reclassified_at', now()
       )
 where e.event_type = 'subscription_started'
   and e.metadata ->> 'provider' = 'stripe'
   and e.metadata ? 'seats'
   and exists (
     select 1
       from public.billing_subscriptions s
      where s.team_id = e.team_id
        and s.trial_ends_at is not null
        and s.trial_ends_at > e.created_at
   );
