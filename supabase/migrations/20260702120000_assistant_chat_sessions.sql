-- ============================================================================
-- Label.AI — per-user chat session persistence (Spec 16.6).
-- One row per workspace user; history is a JSON array of ChatTurn objects.
-- ============================================================================

create table if not exists public.assistant_chat_sessions (
  workspace_user_id  uuid primary key references auth.users(id) on delete cascade,
  history            jsonb not null default '[]'::jsonb,
  updated_at         timestamptz not null default now()
);

create index if not exists assistant_chat_sessions_updated_idx
  on public.assistant_chat_sessions (updated_at desc);

alter table public.assistant_chat_sessions enable row level security;

drop policy if exists "own_select_assistant_chat" on public.assistant_chat_sessions;
create policy "own_select_assistant_chat" on public.assistant_chat_sessions
  for select using (auth.uid() = workspace_user_id);

drop policy if exists "own_insert_assistant_chat" on public.assistant_chat_sessions;
create policy "own_insert_assistant_chat" on public.assistant_chat_sessions
  for insert with check (auth.uid() = workspace_user_id);

drop policy if exists "own_update_assistant_chat" on public.assistant_chat_sessions;
create policy "own_update_assistant_chat" on public.assistant_chat_sessions
  for update using (auth.uid() = workspace_user_id)
  with check (auth.uid() = workspace_user_id);

drop policy if exists "own_delete_assistant_chat" on public.assistant_chat_sessions;
create policy "own_delete_assistant_chat" on public.assistant_chat_sessions
  for delete using (auth.uid() = workspace_user_id);

drop trigger if exists on_assistant_chat_sessions_update on public.assistant_chat_sessions;
create trigger on_assistant_chat_sessions_update
  before update on public.assistant_chat_sessions
  for each row execute function public.touch_updated_at();
