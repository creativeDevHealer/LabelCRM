-- Meta (Facebook) tracking attribution.
--
-- Persists the browser-captured marketing context (UTMs + _fbp/_fbc cookies,
-- fbclid, lead_id, landing URL) on each checkout session at "proceed to pay",
-- so the server-side Conversions API events fired later — Subscribe /
-- InitialPayment at payment confirmation, and Purchase from the renewal cron —
-- can attach the same attribution and Meta browser/click identifiers.
--
-- Nullable + no backfill: pre-existing sessions simply have no attribution and
-- their events still match on hashed email/phone. Written only via the
-- service-role client (checkout actions), so no RLS policy change is needed.

alter table public.tranzila_checkout_sessions
  add column if not exists attribution jsonb;

alter table public.payplus_checkout_sessions
  add column if not exists attribution jsonb;
