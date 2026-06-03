-- ============================================================================
-- pipelines (תהליכים) — user-defined process boards with custom stages.
-- Each pipeline owns an ordered list of stages (jsonb) and a set of items
-- ("tickets") that move between those stages. Activities mirror tasks.
-- ============================================================================

create table if not exists public.pipelines (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,

  name     text not null default 'לידים כלליים',
  -- Stage descriptors, ordered. Each entry: { key, label, color }.
  -- key is referenced by pipeline_items.stage_key; label/color drive the
  -- kanban column header pill.
  stages   jsonb not null default jsonb_build_array(
    jsonb_build_object('key','new',       'label','ליד חדש',     'color','#A6E22D'),
    jsonb_build_object('key','follow_up', 'label','פולו-אפ',     'color','#7DD3FC'),
    jsonb_build_object('key','quote',     'label','הצעת מחיר',   'color','#D8B4FE'),
    jsonb_build_object('key','close',     'label','סגירה',        'color','#A78BFA')
  ),
  position int  not null default 0,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists pipelines_user_id_idx
  on public.pipelines (user_id, position, created_at);

alter table public.pipelines enable row level security;

drop policy if exists "Users can view own pipelines" on public.pipelines;
create policy "Users can view own pipelines" on public.pipelines
  for select using (auth.uid() = user_id);

drop policy if exists "Users can insert own pipelines" on public.pipelines;
create policy "Users can insert own pipelines" on public.pipelines
  for insert with check (auth.uid() = user_id);

drop policy if exists "Users can update own pipelines" on public.pipelines;
create policy "Users can update own pipelines" on public.pipelines
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "Users can delete own pipelines" on public.pipelines;
create policy "Users can delete own pipelines" on public.pipelines
  for delete using (auth.uid() = user_id);

drop trigger if exists on_pipelines_update on public.pipelines;
create trigger on_pipelines_update before update on public.pipelines
  for each row execute function public.touch_updated_at();

-- ----------------------------------------------------------------------------
-- pipeline_items — a single "ticket" in a pipeline.
-- ----------------------------------------------------------------------------
create table if not exists public.pipeline_items (
  id uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade,
  pipeline_id uuid not null references public.pipelines(id) on delete cascade,

  title       text not null default '',
  stage_key   text not null default 'new',

  contact_id    uuid references public.contacts(id) on delete set null,
  contact_name  text not null default '',
  contact_phone text not null default '',
  contact_email text not null default '',

  source      text not null default '',
  assignee    text not null default '',
  priority    text not null default 'בינונית'
                check (priority in ('גבוהה','בינונית','נמוכה')),
  -- Numeric value of the deal — shown on the kanban card pill.
  value_amount numeric,

  -- Both date columns are text so they can carry an optional "THH:MM" suffix
  -- (mirrors tasks.due_date).
  deadline      text,
  follow_up_at  text,

  last_status_change_at timestamptz not null default now(),
  position    int not null default 0,
  custom_fields jsonb not null default '{}'::jsonb,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists pipeline_items_pipeline_idx
  on public.pipeline_items (pipeline_id, stage_key, position);
create index if not exists pipeline_items_user_id_idx
  on public.pipeline_items (user_id, created_at desc);

alter table public.pipeline_items enable row level security;

drop policy if exists "Users can view own pipeline items" on public.pipeline_items;
create policy "Users can view own pipeline items" on public.pipeline_items
  for select using (auth.uid() = user_id);

drop policy if exists "Users can insert own pipeline items" on public.pipeline_items;
create policy "Users can insert own pipeline items" on public.pipeline_items
  for insert with check (auth.uid() = user_id);

drop policy if exists "Users can update own pipeline items" on public.pipeline_items;
create policy "Users can update own pipeline items" on public.pipeline_items
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "Users can delete own pipeline items" on public.pipeline_items;
create policy "Users can delete own pipeline items" on public.pipeline_items
  for delete using (auth.uid() = user_id);

-- Stamp last_status_change_at whenever stage_key changes — drives the
-- "תאריך שינוי סטטוס אחרון" cell shown on the card.
create or replace function public.bump_pipeline_item_status_change()
returns trigger language plpgsql as $$
begin
  if new.stage_key is distinct from old.stage_key then
    new.last_status_change_at := now();
  end if;
  return new;
end;
$$;

drop trigger if exists on_pipeline_items_stage_change on public.pipeline_items;
create trigger on_pipeline_items_stage_change
  before update on public.pipeline_items
  for each row execute function public.bump_pipeline_item_status_change();

drop trigger if exists on_pipeline_items_update on public.pipeline_items;
create trigger on_pipeline_items_update before update on public.pipeline_items
  for each row execute function public.touch_updated_at();

-- ----------------------------------------------------------------------------
-- pipeline_item_activities — timeline entries on an item (mirrors task_activities).
-- ----------------------------------------------------------------------------
create table if not exists public.pipeline_item_activities (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users(id) on delete cascade,
  item_id      uuid not null references public.pipeline_items(id) on delete cascade,
  author       text not null default '',
  role         text not null default '',
  body         text not null,
  occurred_at  timestamptz not null default now(),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create index if not exists pipeline_item_activities_idx
  on public.pipeline_item_activities (item_id, occurred_at desc);

alter table public.pipeline_item_activities enable row level security;

drop policy if exists "own_select" on public.pipeline_item_activities;
create policy "own_select" on public.pipeline_item_activities for select
  using (auth.uid() = user_id);

drop policy if exists "own_insert" on public.pipeline_item_activities;
create policy "own_insert" on public.pipeline_item_activities for insert
  with check (auth.uid() = user_id);

drop policy if exists "own_update" on public.pipeline_item_activities;
create policy "own_update" on public.pipeline_item_activities for update
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "own_delete" on public.pipeline_item_activities;
create policy "own_delete" on public.pipeline_item_activities for delete
  using (auth.uid() = user_id);

drop trigger if exists on_pipeline_item_activities_update on public.pipeline_item_activities;
create trigger on_pipeline_item_activities_update
  before update on public.pipeline_item_activities
  for each row execute function public.touch_updated_at();
