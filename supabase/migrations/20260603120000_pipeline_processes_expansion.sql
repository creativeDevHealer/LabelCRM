-- ============================================================================
-- Processes module expansion — brings the existing pipelines/pipeline_items
-- schema up to the full Processes-module spec:
--
--   * Pipelines (processes) gain:
--       - description (long-form)
--       - statuses jsonb (independent from stages — drives the status picker)
--       - field_defs jsonb (dynamic-field definitions per process)
--
--   * Pipeline items (tickets) gain:
--       - description, status_key, reminder_at
--       - created_by (auth.users — drives "created by" read-only field)
--
--   * pipeline_item_attachments — files attached to a ticket (separate table
--     so the activity feed stays text-only; attachments are listed in their
--     own section but rendered alongside notes in the timeline).
--
--   * last_status_change_at trigger now fires on stage_key OR status_key
--     change (spec: "Last Status Change Date" — status, not stage).
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Pipelines: description, statuses, dynamic-field defs
-- ---------------------------------------------------------------------------
alter table public.pipelines
  add column if not exists description text not null default '';

alter table public.pipelines
  add column if not exists statuses jsonb not null default jsonb_build_array(
    jsonb_build_object('key','new',        'label','חדש',           'color','#7DD3FC'),
    jsonb_build_object('key','in_progress','label','בטיפול',         'color','#A6E22D'),
    jsonb_build_object('key','waiting',    'label','ממתין ללקוח',    'color','#F59E0B'),
    jsonb_build_object('key','docs',       'label','ממתין למסמכים',  'color','#F472B6'),
    jsonb_build_object('key','done',       'label','הושלם',          'color','#8B9BFF'),
    jsonb_build_object('key','canceled',   'label','בוטל',           'color','#94A3B8')
  );

-- Dynamic-field definitions: an ordered list of { key, label, type, options? }.
-- type ∈ ('text','number','currency','date','dropdown','multi','checkbox','boolean').
-- options is used only for dropdown/multi.
alter table public.pipelines
  add column if not exists field_defs jsonb not null default '[]'::jsonb;

-- ---------------------------------------------------------------------------
-- Pipeline items: description, status, reminder, created_by
-- ---------------------------------------------------------------------------
alter table public.pipeline_items
  add column if not exists description text not null default '';

alter table public.pipeline_items
  add column if not exists status_key text not null default 'new';

alter table public.pipeline_items
  add column if not exists reminder_at text;

alter table public.pipeline_items
  add column if not exists created_by uuid references auth.users(id) on delete set null;

create index if not exists pipeline_items_status_idx
  on public.pipeline_items (pipeline_id, status_key);

-- Replace the stage-only trigger with one that also reacts to status changes.
create or replace function public.bump_pipeline_item_status_change()
returns trigger language plpgsql as $$
begin
  if new.stage_key  is distinct from old.stage_key
  or new.status_key is distinct from old.status_key then
    new.last_status_change_at := now();
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Attachments — separate table, RLS-scoped to user.
-- ---------------------------------------------------------------------------
create table if not exists public.pipeline_item_attachments (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade,
  item_id     uuid not null references public.pipeline_items(id) on delete cascade,
  name        text not null,
  url         text not null,
  mime_type   text not null default '',
  size_bytes  bigint not null default 0,
  created_at  timestamptz not null default now()
);

create index if not exists pipeline_item_attachments_item_idx
  on public.pipeline_item_attachments (item_id, created_at desc);

alter table public.pipeline_item_attachments enable row level security;

drop policy if exists "own_select" on public.pipeline_item_attachments;
create policy "own_select" on public.pipeline_item_attachments
  for select using (auth.uid() = user_id);

drop policy if exists "own_insert" on public.pipeline_item_attachments;
create policy "own_insert" on public.pipeline_item_attachments
  for insert with check (auth.uid() = user_id);

drop policy if exists "own_delete" on public.pipeline_item_attachments;
create policy "own_delete" on public.pipeline_item_attachments
  for delete using (auth.uid() = user_id);

-- Bucket for attachment binaries.
insert into storage.buckets (id, name, public)
values ('pipeline-attachments', 'pipeline-attachments', true)
on conflict (id) do nothing;

drop policy if exists "auth read pipeline-attachments" on storage.objects;
create policy "auth read pipeline-attachments" on storage.objects
  for select using (bucket_id = 'pipeline-attachments');

drop policy if exists "auth write pipeline-attachments" on storage.objects;
create policy "auth write pipeline-attachments" on storage.objects
  for insert with check (
    bucket_id = 'pipeline-attachments' and auth.role() = 'authenticated'
  );

drop policy if exists "auth delete pipeline-attachments" on storage.objects;
create policy "auth delete pipeline-attachments" on storage.objects
  for delete using (
    bucket_id = 'pipeline-attachments' and auth.role() = 'authenticated'
  );
