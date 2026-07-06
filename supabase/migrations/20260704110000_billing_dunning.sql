-- ============================================================================
-- Failed-renewal dunning.
--
-- When a saved-token charge is declined the renewal cron now retries over a
-- short grace window and emails the customer, instead of silently letting
-- access lapse. These columns track that state:
--
--   charge_retry_count → consecutive failed charge attempts (reset to 0 on
--     any successful charge).
--   last_dunning_at    → when we last emailed the customer about a failure.
--   dunning_status     → null (healthy) | 'retrying' (in grace) | 'lapsed'
--     (grace exhausted, access revoked).
-- ============================================================================

alter table public.billing_subscriptions
  add column if not exists charge_retry_count integer not null default 0;

alter table public.billing_subscriptions
  add column if not exists last_dunning_at timestamptz;

alter table public.billing_subscriptions
  add column if not exists dunning_status text;
