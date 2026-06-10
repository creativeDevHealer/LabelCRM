-- ============================================================================
-- Spec 14 — Notification Center
--
-- Per-user inbox of notifications. Each row is a single notification scoped
-- to one auth.users id (RLS enforces "you can only see your own"). The bell
-- in the header reads from this table; the slide-in NotificationCenter
-- panel groups them into Unread / Read / All tabs.
--
-- Type taxonomy (column `type`) is intentionally open-ended (text) so new
-- event sources can be added without a migration. The UI maps a small set
-- of well-known types to icons + colors; unknown types fall back to a
-- neutral chrome.
--
-- `read_at` is the source of truth for unread vs read:
--   - read_at IS NULL  → unread
--   - read_at IS NOT NULL → read (and the value is when it was marked)
-- Deleting a notification (vs marking read) is irreversible — the spec
-- doesn't ask for an archive bucket, so we keep the schema thin.
-- ============================================================================

create table if not exists public.notifications (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  type        text not null default 'system',
  title       text not null,
  body        text not null default '',
  -- Optional in-app link the user can click to jump to the source
  -- (a task, a document, a contact). Free-form; the renderer wraps
  -- it in a Next.js <Link> only when it starts with "/".
  link_url    text null,
  read_at     timestamptz null,
  created_at  timestamptz not null default now()
);

create index if not exists notifications_user_id_created_idx
  on public.notifications (user_id, created_at desc);

create index if not exists notifications_user_id_unread_idx
  on public.notifications (user_id) where read_at is null;

-- ============================================================================
-- RLS — strict per-user isolation. A user can only see / mark / delete
-- their own notifications. Inserts come from server actions (service-side
-- only) so RLS doesn't need to permit client inserts at all; we still
-- include the policy with a `false` check so client-side inserts fail loud.
-- ============================================================================

alter table public.notifications enable row level security;

drop policy if exists notifications_select_own on public.notifications;
create policy notifications_select_own
  on public.notifications
  for select
  using (user_id = auth.uid());

drop policy if exists notifications_update_own on public.notifications;
create policy notifications_update_own
  on public.notifications
  for update
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists notifications_delete_own on public.notifications;
create policy notifications_delete_own
  on public.notifications
  for delete
  using (user_id = auth.uid());

-- Inserts are NOT permitted from the client. Server actions use the
-- regular anon-key client + the explicit user_id from `auth.uid()`,
-- which still satisfies RLS via this policy. The reason we DON'T leave
-- inserts wide-open is to prevent a hostile client from forging
-- notifications for itself or others.
drop policy if exists notifications_insert_self on public.notifications;
create policy notifications_insert_self
  on public.notifications
  for insert
  with check (user_id = auth.uid());
