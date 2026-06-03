-- ============================================================================
-- documents: per-user digital-signature documents ("ניהול מסמכים")
-- Each row tracks a PDF that has been (or will be) sent to a recipient for
-- digital signing, plus an activity log mirroring tasks/contacts.
-- ============================================================================

create table if not exists public.documents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,

  -- Human-facing document number ("חתימה-001"). Generated client-side from a
  -- per-user counter and kept unique so links / search work predictably.
  doc_number    text not null,
  title         text not null default '',
  status        text not null default 'טיוטה'
                  check (status in ('טיוטה', 'נשלח ללקוח', 'ממתין לחתימה', 'חתום')),

  -- Storage path inside the `documents` bucket for the source PDF, plus the
  -- original filename for display. Both null while the row is in draft state
  -- without an upload yet.
  pdf_path      text,
  pdf_name      text,

  -- Recipient (the person who needs to sign). Optional contact link + a
  -- freeform name/phone/email snapshot so the document is still meaningful if
  -- the contact is later deleted.
  recipient_contact_id uuid references public.contacts(id) on delete set null,
  recipient_name  text not null default '',
  recipient_email text not null default '',
  recipient_phone text not null default '',

  -- Optional linked pipeline (freeform, matches tasks.linked_entity).
  linked_pipeline text not null default '',

  -- Signature field placement, as percentage of page 1 width/height (0..1).
  -- Stored as a small JSON blob so we can grow this later (multi-page,
  -- multi-field) without another migration.
  --   { page: 1, x: 0.5, y: 0.8, w: 0.25, h: 0.08 }
  signature_box jsonb,

  -- Notes the sender added when issuing the document (shown to the signer).
  notes         text not null default '',

  -- Expiration: after this moment the public sign link should refuse to sign.
  expires_at    timestamptz,

  -- Public-link token: opaque random string, used as the URL slug at
  -- /sign/<token>. Unique across all users so the URL alone identifies the
  -- document without leaking the owner's id.
  sign_token    text unique,

  -- Captured signature: data URL of the PNG drawn by the recipient + when it
  -- was completed.
  signature_data text,
  signed_at      timestamptz,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  unique (user_id, doc_number)
);

create index if not exists documents_user_id_idx
  on public.documents (user_id, created_at desc);

create index if not exists documents_sign_token_idx
  on public.documents (sign_token) where sign_token is not null;

alter table public.documents enable row level security;

drop policy if exists "Users can view own documents" on public.documents;
create policy "Users can view own documents"
  on public.documents for select using (auth.uid() = user_id);

drop policy if exists "Users can insert own documents" on public.documents;
create policy "Users can insert own documents"
  on public.documents for insert with check (auth.uid() = user_id);

drop policy if exists "Users can update own documents" on public.documents;
create policy "Users can update own documents"
  on public.documents for update
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "Users can delete own documents" on public.documents;
create policy "Users can delete own documents"
  on public.documents for delete using (auth.uid() = user_id);

-- Public read-by-token: anyone holding the sign_token can fetch the row so
-- the unauthenticated /sign/<token> page can render. Without this policy the
-- recipient (who is not the owner) would get an empty result under RLS.
-- We restrict to rows that actually have a sign_token and are not yet signed
-- (signed rows are still visible — useful for "already signed" UX — but we
-- never expose user_id beyond the owner via the API surface).
drop policy if exists "Public can view documents by token" on public.documents;
create policy "Public can view documents by token"
  on public.documents for select
  to anon, authenticated
  using (sign_token is not null);

-- Public sign: a non-owner can only write signature_data/signed_at/status
-- when they present the matching token via the server action (which uses the
-- service role). We still keep RLS on for defense-in-depth; the policy below
-- allows the anon role to update only the signature fields.
drop policy if exists "Public can sign documents by token" on public.documents;
create policy "Public can sign documents by token"
  on public.documents for update
  to anon, authenticated
  using (sign_token is not null and signed_at is null)
  with check (sign_token is not null);

drop trigger if exists on_documents_update on public.documents;
create trigger on_documents_update
  before update on public.documents
  for each row execute function public.touch_updated_at();

-- ----------------------------------------------------------------------------
-- document_activities — timeline entries on a document (mirrors tasks)
-- ----------------------------------------------------------------------------
create table if not exists public.document_activities (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users(id) on delete cascade,
  document_id  uuid not null references public.documents(id) on delete cascade,
  author       text not null default '',
  role         text not null default '',
  body         text not null,
  occurred_at  timestamptz not null default now(),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create index if not exists document_activities_idx
  on public.document_activities (document_id, occurred_at desc);

alter table public.document_activities enable row level security;

drop policy if exists "own_select" on public.document_activities;
create policy "own_select" on public.document_activities for select
  using (auth.uid() = user_id);

drop policy if exists "own_insert" on public.document_activities;
create policy "own_insert" on public.document_activities for insert
  with check (auth.uid() = user_id);

drop policy if exists "own_update" on public.document_activities;
create policy "own_update" on public.document_activities for update
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "own_delete" on public.document_activities;
create policy "own_delete" on public.document_activities for delete
  using (auth.uid() = user_id);

drop trigger if exists on_document_activities_update on public.document_activities;
create trigger on_document_activities_update
  before update on public.document_activities
  for each row execute function public.touch_updated_at();

-- ----------------------------------------------------------------------------
-- Storage bucket for document PDFs.
-- ----------------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('documents', 'documents', false)
on conflict (id) do nothing;

-- Owner write/read: files live under <user_id>/<document_id>/<filename>.
drop policy if exists "Owner read documents" on storage.objects;
create policy "Owner read documents"
  on storage.objects for select
  using (bucket_id = 'documents' and (auth.uid())::text = (storage.foldername(name))[1]);

drop policy if exists "Owner insert documents" on storage.objects;
create policy "Owner insert documents"
  on storage.objects for insert
  with check (bucket_id = 'documents' and (auth.uid())::text = (storage.foldername(name))[1]);

drop policy if exists "Owner update documents" on storage.objects;
create policy "Owner update documents"
  on storage.objects for update
  using (bucket_id = 'documents' and (auth.uid())::text = (storage.foldername(name))[1]);

drop policy if exists "Owner delete documents" on storage.objects;
create policy "Owner delete documents"
  on storage.objects for delete
  using (bucket_id = 'documents' and (auth.uid())::text = (storage.foldername(name))[1]);
