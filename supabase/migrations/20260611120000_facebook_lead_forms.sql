-- ============================================================================
-- Spec: Facebook Lead Forms integration.
--
-- Goal: connect to Facebook Ad Manager via OAuth, subscribe to leadgen
-- webhook events from selected pages, and auto-create a contact +
-- "New Lead" pipeline item every time someone submits a Facebook lead
-- form.
--
-- Token storage piggybacks on `user_integrations.config` (id =
-- 'facebook-lead-forms'). Per-page subscription state and raw lead
-- idempotency need their own tables, defined here.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- facebook_pages — one row per FB page the user has authorized + flagged
-- as "monitor for leads".
-- ---------------------------------------------------------------------------
create table if not exists public.facebook_pages (
  id                  uuid primary key default gen_random_uuid(),
  workspace_user_id   uuid not null references auth.users(id) on delete cascade,
  page_id             text not null,             -- Facebook page id
  page_name           text not null,
  page_access_token   text not null,             -- long-lived page token
  is_subscribed       boolean not null default false,
  last_error          text,                      -- last webhook subscribe error
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  unique (workspace_user_id, page_id)
);

create index if not exists facebook_pages_workspace_idx
  on public.facebook_pages (workspace_user_id);

alter table public.facebook_pages enable row level security;

drop policy if exists "own_select_facebook_pages" on public.facebook_pages;
create policy "own_select_facebook_pages" on public.facebook_pages
  for select using (auth.uid() = workspace_user_id);

drop policy if exists "own_insert_facebook_pages" on public.facebook_pages;
create policy "own_insert_facebook_pages" on public.facebook_pages
  for insert with check (auth.uid() = workspace_user_id);

drop policy if exists "own_update_facebook_pages" on public.facebook_pages;
create policy "own_update_facebook_pages" on public.facebook_pages
  for update using (auth.uid() = workspace_user_id)
  with check (auth.uid() = workspace_user_id);

drop policy if exists "own_delete_facebook_pages" on public.facebook_pages;
create policy "own_delete_facebook_pages" on public.facebook_pages
  for delete using (auth.uid() = workspace_user_id);

-- ---------------------------------------------------------------------------
-- facebook_leads — raw lead records. Primary purpose is idempotency: if
-- Facebook redelivers the same leadgen notification (it does, sometimes
-- multiple times per lead), the unique constraint on
-- (workspace_user_id, leadgen_id) prevents creating duplicate
-- contact/pipeline_item rows. Also keeps an audit trail of what arrived.
-- ---------------------------------------------------------------------------
create table if not exists public.facebook_leads (
  id                  uuid primary key default gen_random_uuid(),
  workspace_user_id   uuid not null references auth.users(id) on delete cascade,
  leadgen_id          text not null,             -- Meta's lead id
  page_id             text not null,
  form_id             text,
  form_name           text,
  ad_id               text,
  campaign_id         text,
  raw_payload         jsonb not null,            -- full Graph API response
  contact_id          uuid references public.contacts(id) on delete set null,
  pipeline_item_id    uuid references public.pipeline_items(id) on delete set null,
  status              text not null default 'received'
                       check (status in ('received', 'processed', 'failed', 'duplicate')),
  error               text,
  received_at         timestamptz not null default now(),
  processed_at        timestamptz,
  unique (workspace_user_id, leadgen_id)
);

create index if not exists facebook_leads_workspace_idx
  on public.facebook_leads (workspace_user_id);
create index if not exists facebook_leads_status_idx
  on public.facebook_leads (status) where status <> 'processed';

alter table public.facebook_leads enable row level security;

drop policy if exists "own_select_facebook_leads" on public.facebook_leads;
create policy "own_select_facebook_leads" on public.facebook_leads
  for select using (auth.uid() = workspace_user_id);

-- INSERT happens in the webhook receiver under the service role —
-- the webhook is unauthenticated (signed by FB instead). We still
-- enforce the policy so direct anon/auth writes are blocked.
drop policy if exists "own_insert_facebook_leads" on public.facebook_leads;
create policy "own_insert_facebook_leads" on public.facebook_leads
  for insert with check (auth.uid() = workspace_user_id);

drop policy if exists "own_update_facebook_leads" on public.facebook_leads;
create policy "own_update_facebook_leads" on public.facebook_leads
  for update using (auth.uid() = workspace_user_id)
  with check (auth.uid() = workspace_user_id);

-- touch_updated_at trigger for facebook_pages.
drop trigger if exists on_facebook_pages_update on public.facebook_pages;
create trigger on_facebook_pages_update
  before update on public.facebook_pages
  for each row execute function public.touch_updated_at();
