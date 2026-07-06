-- ============================================================================
-- Show the saved payment method in the billing UI.
--
-- We only ever store the Tranzila token (not the PAN). These two display-only
-- fields let the UI render "•••• 1234 · Visa" instead of a bare "card saved".
-- ============================================================================

alter table public.billing_subscriptions
  add column if not exists card_last4 text;

alter table public.billing_subscriptions
  add column if not exists card_brand text;
