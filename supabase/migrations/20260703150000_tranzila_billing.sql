-- ============================================================================
-- Tranzila billing.
--
-- Two tables, ported from the proven chatmen-onboarding flow but adapted to
-- LabelCRM's plan model (growth / advanced × monthly / yearly):
--
--   tranzila_checkout_sessions — one row per checkout attempt. Created
--     "pending" when the user opens the payment iframe; flipped to
--     "complete"/"failed" by the Tranzila notify webhook. Holds the captured
--     card token (tranmode=AK / K) so renewals can re-charge later.
--
--   billing_subscriptions — the single source of truth for a user's paid
--     access. One row per user, upserted by the webhook + renewal cron.
--
-- Renewals are driven by our own cron (charge-tranzila), NOT Tranzila
-- standing orders — we re-charge the saved token at end-of-period. Cancel
-- simply flips will_renew=false and lets access lapse at expires_at.
-- ============================================================================

create extension if not exists pgcrypto;

-- Shared updated_at trigger for the billing tables.
create or replace function public.set_billing_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = timezone('utc'::text, now());
  return new;
end;
$$;

/* -------------------------------------------------------------------------- */
/* Checkout sessions                                                          */
/* -------------------------------------------------------------------------- */

create table if not exists public.tranzila_checkout_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  plan_id text not null,
  cadence text not null default 'monthly',
  checkout_mode text not null default 'immediate',
  status text not null default 'pending',
  amount_total numeric(10, 2),
  currency text not null default 'ILS',
  tranzila_transaction_index text,
  tranzila_token text,
  tranzila_expdate text,
  charge_scheduled_at timestamptz,
  raw_payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc'::text, now()),
  updated_at timestamptz not null default timezone('utc'::text, now()),
  completed_at timestamptz
);

create index if not exists tranzila_checkout_sessions_user_idx
  on public.tranzila_checkout_sessions (user_id, created_at desc);

create index if not exists tranzila_checkout_sessions_status_idx
  on public.tranzila_checkout_sessions (status)
  where status = 'pending';

drop trigger if exists set_tranzila_checkout_sessions_updated_at
  on public.tranzila_checkout_sessions;
create trigger set_tranzila_checkout_sessions_updated_at
  before update on public.tranzila_checkout_sessions
  for each row execute function public.set_billing_updated_at();

alter table public.tranzila_checkout_sessions enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'tranzila_checkout_sessions'
      and policyname = 'tranzila_checkout_sessions_select_own'
  ) then
    create policy tranzila_checkout_sessions_select_own
      on public.tranzila_checkout_sessions
      for select to authenticated
      using (auth.uid() = user_id);
  end if;
end;
$$;

/* -------------------------------------------------------------------------- */
/* Subscriptions                                                              */
/* -------------------------------------------------------------------------- */

create table if not exists public.billing_subscriptions (
  user_id uuid primary key references auth.users (id) on delete cascade,
  plan_id text not null,
  cadence text not null default 'monthly',
  access_level text not null default 'inactive'
    check (access_level in ('inactive', 'trial', 'active')),
  is_active boolean not null default false,
  trial_active boolean not null default false,
  will_renew boolean not null default false,
  product_identifier text,
  store text not null default 'tranzila',
  period_type text,
  amount numeric(10, 2),
  currency text not null default 'ILS',
  expires_at timestamptz,
  trial_ends_at timestamptz,
  tranzila_token text,
  tranzila_expdate text,
  last_transaction_index text,
  sync_source text not null default 'webhook'
    check (sync_source in ('webhook', 'renewal', 'manual')),
  sync_payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc'::text, now()),
  updated_at timestamptz not null default timezone('utc'::text, now())
);

-- Renewal/trial-charge cron scan: "due and still renewing".
create index if not exists billing_subscriptions_renew_due_idx
  on public.billing_subscriptions (expires_at)
  where will_renew = true and access_level = 'active' and trial_active = false;

create index if not exists billing_subscriptions_trial_due_idx
  on public.billing_subscriptions (trial_ends_at)
  where will_renew = true and trial_active = true;

drop trigger if exists set_billing_subscriptions_updated_at
  on public.billing_subscriptions;
create trigger set_billing_subscriptions_updated_at
  before update on public.billing_subscriptions
  for each row execute function public.set_billing_updated_at();

alter table public.billing_subscriptions enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'billing_subscriptions'
      and policyname = 'billing_subscriptions_select_own'
  ) then
    create policy billing_subscriptions_select_own
      on public.billing_subscriptions
      for select to authenticated
      using (auth.uid() = user_id);
  end if;
end;
$$;
