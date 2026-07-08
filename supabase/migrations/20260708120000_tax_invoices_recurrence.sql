-- Sequential tax-invoice numbering + custom recurrence rule storage.

create table if not exists public.billing_invoice_sequence (
  id int primary key default 1 check (id = 1),
  next_number bigint not null default 1
);

insert into public.billing_invoice_sequence (id, next_number)
values (1, 1)
on conflict (id) do nothing;

alter table public.tranzila_checkout_sessions
  add column if not exists tax_invoice_number text;

alter table public.tranzila_checkout_sessions
  add column if not exists tax_invoice_issued_at timestamptz;

create unique index if not exists tranzila_checkout_sessions_tax_invoice_number_uidx
  on public.tranzila_checkout_sessions (tax_invoice_number)
  where tax_invoice_number is not null;

alter table public.calendar_events
  add column if not exists recurrence_rule jsonb;
