-- ============================================================================
-- Tighten document RLS so the public-by-token policies don't leak.
--
-- Bug: the original migration created the public sign-link policies for both
--      `anon` AND `authenticated` roles. Postgres combines permissive RLS
--      policies with OR, so for any logged-in user the visibility rule
--      degraded to:
--          (auth.uid() = user_id) OR (sign_token is not null)
--      Every document with a sign_token (i.e. any document ever sent) became
--      visible to every other authenticated account. Same shape for the
--      public update-by-token policy.
--
-- Fix: scope both public-by-token policies to the `anon` role only. The
--      unauthenticated /sign/<token> page is what needs them; authenticated
--      owners already see their rows via the owner-scoped policies, and a
--      different user's documents should never be visible to them.
-- ============================================================================

drop policy if exists "Public can view documents by token" on public.documents;
create policy "Public can view documents by token"
  on public.documents for select
  to anon
  using (sign_token is not null);

drop policy if exists "Public can sign documents by token" on public.documents;
create policy "Public can sign documents by token"
  on public.documents for update
  to anon
  using (sign_token is not null and signed_at is null)
  with check (sign_token is not null);
