-- PayPlus billing.
--
-- Replaces Tranzila for all NEW checkouts. The tranzila_* columns and the
-- tranzila_checkout_sessions table are deliberately left in place: existing
-- subscribers still hold Tranzila tokens, and the renewal cron keeps charging
-- them through Tranzila until they lapse or re-enter a card. Nothing is
-- dropped, so this migration is safe to run against live billing data.

-- Saved card token + the customer uid PayPlus requires alongside it. Unlike
-- Tranzila there is no expdate — the token alone identifies the card, but
-- Transactions/Charge rejects use_token without customer_uid.
alter table public.billing_subscriptions
  add column if not exists payplus_token text;

alter table public.billing_subscriptions
  add column if not exists payplus_customer_uid text;

-- Checkout sessions, mirroring tranzila_checkout_sessions so the provisioning
-- layer only differs by table name and provider column names.
create table if not exists public.payplus_checkout_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  plan_id text not null,
  cadence text not null check (cadence in ('monthly', 'yearly')),
  -- 'renewal' rows are written by the charge cron so each successful renewal
  -- appears in invoice history and gets a tax invoice.
  checkout_mode text not null default 'immediate'
    check (checkout_mode in ('immediate', 'trial', 'update_card', 'renewal')),
  status text not null default 'pending'
    check (status in ('pending', 'complete', 'failed')),
  amount_total numeric(10, 2) not null default 0,
  currency text not null default 'ILS',
  payplus_page_request_uid text,
  payplus_transaction_uid text,
  payplus_token text,
  payplus_customer_uid text,
  charge_scheduled_at timestamptz,
  -- Tax invoices are issued off the session row, sharing one monotonic
  -- sequence with the Tranzila sessions table.
  tax_invoice_number text,
  tax_invoice_issued_at timestamptz,
  raw_payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  completed_at timestamptz
);

create index if not exists payplus_checkout_sessions_user_id_idx
  on public.payplus_checkout_sessions (user_id);

create index if not exists payplus_checkout_sessions_charge_due_idx
  on public.payplus_checkout_sessions (charge_scheduled_at)
  where charge_scheduled_at is not null;

alter table public.payplus_checkout_sessions enable row level security;

-- Select-own only. Every write goes through the service role, exactly as with
-- the Tranzila sessions table.
drop policy if exists "payplus_checkout_sessions_select_own"
  on public.payplus_checkout_sessions;

create policy "payplus_checkout_sessions_select_own"
  on public.payplus_checkout_sessions
  for select
  to authenticated
  using (auth.uid() = user_id);

drop trigger if exists set_payplus_checkout_sessions_updated_at
  on public.payplus_checkout_sessions;

-- Reuses the shared billing trigger defined in 20260703150000_tranzila_billing.
create trigger set_payplus_checkout_sessions_updated_at
before update on public.payplus_checkout_sessions
for each row
execute function public.set_billing_updated_at();
