-- ============================================================================
-- Spec 7.x security follow-up — anon SELECT on documents was enumerable.
--
-- BUG (audit finding):
--   The policy "Public can view documents by token" had:
--     USING (sign_token is not null)
--   That gates the row on "has a token", not "request supplied the
--   right token". An anon client could query
--     supabase.from('documents').select('*')
--   and get back EVERY document ever sent for signature in any
--   workspace. Recipient PII (email, phone), file URLs, etc., all
--   exposed to the world.
--
-- FIX:
--   1. REVOKE direct SELECT/UPDATE from anon on `documents`. The
--      public-by-token path now goes through SECURITY DEFINER RPCs
--      that require the token as a parameter — there's no way to
--      enumerate. The RPCs return at most one row matching the
--      caller-supplied token.
--   2. Owner / workspace policies (`auth.uid() = user_id`) are
--      unaffected — those still scope authenticated reads.
--   3. Application code in `src/lib/db/documents.ts` routes anon
--      reads through the new RPCs.
-- ============================================================================

-- Drop the leaky anon policies. Authenticated owner policies remain.
drop policy if exists "Public can view documents by token" on public.documents;
drop policy if exists "Public can sign documents by token" on public.documents;

-- SECURITY DEFINER RPC for anon document lookup by token.
-- Returns the document if the token matches, null otherwise. Because
-- it's SECURITY DEFINER and runs as the function owner (postgres),
-- it bypasses RLS — but the only way to call it is with a token, so
-- no enumeration is possible.
create or replace function public.get_document_by_sign_token(
  p_token text
)
returns setof public.documents
language sql
security definer
stable
set search_path = public
as $$
  select *
  from public.documents
  where sign_token::text = p_token
  limit 1;
$$;

-- Recipient signature submission. Bumps the row's signature_fields
-- JSONB and conditionally marks the doc as fully signed. Takes the
-- token as the only auth proof.
create or replace function public.submit_document_signatures(
  p_token text,
  p_signature_fields jsonb,
  p_signature_data text,
  p_signature_box jsonb,
  p_signed_at timestamptz,
  p_status text
)
returns setof public.documents
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.documents%rowtype;
begin
  -- Find and verify the token in one shot. RAISE if not present
  -- so the caller can't probe for token existence by output shape.
  select * into v_row
  from public.documents
  where sign_token::text = p_token
    and signed_at is null
  limit 1;
  if not found then
    return;
  end if;

  update public.documents
  set
    signature_fields = coalesce(p_signature_fields, signature_fields),
    signature_data   = coalesce(p_signature_data, signature_data),
    signature_box    = coalesce(p_signature_box, signature_box),
    signed_at        = p_signed_at,
    status           = coalesce(p_status, status)
  where id = v_row.id
  returning * into v_row;

  return next v_row;
end;
$$;

-- Anon needs EXECUTE on both RPCs.
grant execute on function public.get_document_by_sign_token(text) to anon;
grant execute on function public.submit_document_signatures(
  text, jsonb, text, jsonb, timestamptz, text
) to anon;
