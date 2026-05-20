-- ============================================================================
-- tasks: per-user task management ("ניהול משימות") + per-task activity log
-- Run via `supabase db push` or the SQL editor.
-- ============================================================================

create table if not exists public.tasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,

  title         text not null,
  description   text not null default '',
  due_date      date,
  reminder_at   timestamptz,
  status        text not null default 'פתוח'
                  check (status in ('פתוח', 'בתהליך', 'הושלם', 'בוטל')),
  priority      text not null default 'בינונית'
                  check (priority in ('גבוהה', 'בינונית', 'נמוכה')),
  assignee      text not null default '',
  linked_entity text not null default '',

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists tasks_user_id_idx
  on public.tasks (user_id, created_at desc);

alter table public.tasks enable row level security;

drop policy if exists "Users can view own tasks" on public.tasks;
create policy "Users can view own tasks"
  on public.tasks for select using (auth.uid() = user_id);

drop policy if exists "Users can insert own tasks" on public.tasks;
create policy "Users can insert own tasks"
  on public.tasks for insert with check (auth.uid() = user_id);

drop policy if exists "Users can update own tasks" on public.tasks;
create policy "Users can update own tasks"
  on public.tasks for update
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "Users can delete own tasks" on public.tasks;
create policy "Users can delete own tasks"
  on public.tasks for delete using (auth.uid() = user_id);

drop trigger if exists on_tasks_update on public.tasks;
create trigger on_tasks_update
  before update on public.tasks
  for each row execute function public.touch_updated_at();

-- ----------------------------------------------------------------------------
-- task_activities  (תיעוד ופעילות) — timeline entries on a task
-- ----------------------------------------------------------------------------
create table if not exists public.task_activities (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade,
  task_id     uuid not null references public.tasks(id) on delete cascade,
  author      text not null default '',
  role        text not null default '',
  body        text not null,
  occurred_at timestamptz not null default now(),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists task_activities_idx
  on public.task_activities (task_id, occurred_at desc);

alter table public.task_activities enable row level security;

drop policy if exists "own_select" on public.task_activities;
create policy "own_select" on public.task_activities for select
  using (auth.uid() = user_id);

drop policy if exists "own_insert" on public.task_activities;
create policy "own_insert" on public.task_activities for insert
  with check (auth.uid() = user_id);

drop policy if exists "own_update" on public.task_activities;
create policy "own_update" on public.task_activities for update
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "own_delete" on public.task_activities;
create policy "own_delete" on public.task_activities for delete
  using (auth.uid() = user_id);

drop trigger if exists on_task_activities_update on public.task_activities;
create trigger on_task_activities_update
  before update on public.task_activities
  for each row execute function public.touch_updated_at();
