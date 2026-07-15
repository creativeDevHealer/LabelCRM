-- ============================================================================
-- Lee brief §8 — AI-mapped landing-page lead webhooks.
--
-- One row per webhook. Lifecycle:
--   awaiting_sample  → created; the public endpoint stores the first POST
--                      as sample_payload and moves to awaiting_mapping.
--   awaiting_mapping → a sample exists; the AI proposes a field mapping the
--                      user reviews/approves in the UI.
--   active           → mapping approved; every POST becomes a contact.
--   paused           → endpoint acknowledges but creates nothing.
-- Re-analysis: the UI can reset status to awaiting_sample; the next test
-- lead refreshes sample_payload without minting a new webhook/URL.
-- ============================================================================

create table if not exists public.lead_webhooks (
  id               uuid primary key default gen_random_uuid(),
  team_id          uuid references public.teams(id) on delete cascade,
  user_id          uuid not null references auth.users(id) on delete cascade,
  name             text not null default 'Webhook חדש',
  /* URL-safe secret slug — the public endpoint path segment. */
  token            text not null unique,
  status           text not null default 'awaiting_sample'
                     check (status in ('awaiting_sample','awaiting_mapping','active','paused')),
  /* Approved mapping: { "fields": [{ "source": <payload key>,
     "target": "fullName"|"firstName"|"lastName"|"phone"|"email"|"company"|"custom:<fieldId>"|"ignore" }] } */
  field_mapping    jsonb,
  /* Last test-lead payload captured while awaiting mapping. */
  sample_payload   jsonb,
  source_url       text not null default '',
  leads_count      int  not null default 0,
  last_activity_at timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create index if not exists lead_webhooks_team_idx
  on public.lead_webhooks (team_id, created_at desc);
create index if not exists lead_webhooks_token_idx
  on public.lead_webhooks (token);

alter table public.lead_webhooks enable row level security;

-- Same contacts-module team policies as the rest of the lead surface.
create policy "team_select" on public.lead_webhooks for select
  using (team_id in (select public.readable_team_ids('contacts')));
create policy "team_insert" on public.lead_webhooks for insert
  with check (
    team_id in (select public.writable_team_ids('contacts'))
    and user_id = auth.uid()
  );
create policy "team_update" on public.lead_webhooks for update
  using (team_id in (select public.writable_team_ids('contacts')))
  with check (team_id in (select public.writable_team_ids('contacts')));
create policy "team_delete" on public.lead_webhooks for delete
  using (team_id in (select public.writable_team_ids('contacts')));

drop trigger if exists fill_team_id on public.lead_webhooks;
create trigger fill_team_id before insert on public.lead_webhooks
  for each row execute function public.fill_team_id();

drop trigger if exists on_lead_webhooks_update on public.lead_webhooks;
create trigger on_lead_webhooks_update
  before update on public.lead_webhooks
  for each row execute function public.touch_updated_at();
