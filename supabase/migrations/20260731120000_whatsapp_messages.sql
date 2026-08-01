-- WhatsApp conversations + messages (WAHA inbound/outbound).
--
-- The WAHA webhook receives `message` and `message.ack` events and persists
-- them here so the CRM has conversation history rather than dropping inbound
-- traffic. Written exclusively by the webhook via the service-role client
-- (there is no session cookie on that request), so no INSERT policy for end
-- users is granted — read-only from the app.
--
-- Tenancy: `workspace_user_id` is derived from the WAHA session name
-- (`w-<workspace-id>`), which only our server ever assigns. Reads reuse the
-- same team-scoping helpers as the rest of the CRM.

create table if not exists public.whatsapp_chats (
  id                  uuid primary key default gen_random_uuid(),
  workspace_user_id   uuid not null references auth.users(id) on delete cascade,
  team_id             uuid,
  -- WhatsApp chat id, e.g. "972501234567@c.us". Unique per workspace.
  chat_id             text not null,
  -- Best-known display name and E.164-ish number for the counterparty.
  display_name        text,
  phone               text,
  last_message_at     timestamptz,
  last_message_text   text,
  unread_count        integer not null default 0,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  unique (workspace_user_id, chat_id)
);

create index if not exists whatsapp_chats_ws_recent
  on public.whatsapp_chats (workspace_user_id, last_message_at desc nulls last);

create table if not exists public.whatsapp_messages (
  id                  uuid primary key default gen_random_uuid(),
  workspace_user_id   uuid not null references auth.users(id) on delete cascade,
  team_id             uuid,
  chat_row_id         uuid not null references public.whatsapp_chats(id) on delete cascade,
  -- WhatsApp's own message id. Unique per workspace so a webhook redelivery
  -- (WAHA retries up to 5 times) can never duplicate a message.
  external_id         text not null,
  chat_id             text not null,
  direction           text not null check (direction in ('in', 'out')),
  body                text,
  -- 'chat' | 'image' | 'video' | 'document' | 'audio' | 'location' | ...
  message_type        text not null default 'chat',
  media_url           text,
  -- WhatsApp ack ladder: 1 sent, 2 delivered, 3 read, 4 played.
  ack                 integer,
  sent_at             timestamptz not null default now(),
  raw                 jsonb,
  created_at          timestamptz not null default now(),
  unique (workspace_user_id, external_id)
);

create index if not exists whatsapp_messages_chat_time
  on public.whatsapp_messages (chat_row_id, sent_at desc);

alter table public.whatsapp_chats enable row level security;
alter table public.whatsapp_messages enable row level security;

-- Read-only for the app; the webhook writes with the service-role key, which
-- bypasses RLS. Deliberately no insert/update policy for end users — nothing
-- in the UI should be forging inbound messages.
drop policy if exists "team_select" on public.whatsapp_chats;
create policy "team_select" on public.whatsapp_chats for select
  using (team_id in (select public.readable_team_ids('contacts')));

drop policy if exists "team_select" on public.whatsapp_messages;
create policy "team_select" on public.whatsapp_messages for select
  using (team_id in (select public.readable_team_ids('contacts')));

-- Marking a conversation read is the ONE write the app performs. Scope it to
-- the single column: an RLS policy alone would permit rewriting message text,
-- display names or timestamps, which nothing in the UI should be able to do.
revoke insert, update, delete on public.whatsapp_chats from authenticated;
revoke insert, update, delete on public.whatsapp_messages from authenticated;
grant update (unread_count) on public.whatsapp_chats to authenticated;

drop policy if exists "team_mark_read" on public.whatsapp_chats;
create policy "team_mark_read" on public.whatsapp_chats for update
  using (team_id in (select public.writable_team_ids('contacts')))
  with check (team_id in (select public.writable_team_ids('contacts')));

-- Atomic unread increment. Done in SQL rather than read-modify-write in the
-- webhook so two messages delivered concurrently can't lose a count.
create or replace function public.bump_whatsapp_unread(p_chat_id uuid)
returns void
language sql security definer
set search_path = public
as $$
  update public.whatsapp_chats
     set unread_count = unread_count + 1
   where id = p_chat_id;
$$;

-- NOTE: the shared public.fill_team_id() trigger resolves the team from
-- `new.user_id` or `auth.uid()`. Neither exists here — these rows are written
-- by the WAHA webhook with the service-role key (no auth.uid()) and the owner
-- column is `workspace_user_id` — so it would silently leave team_id null and
-- the rows would be invisible to every RLS read. Derive it explicitly instead.
create or replace function public.fill_team_id_from_workspace()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if new.team_id is null then
    new.team_id := public.personal_team_id(new.workspace_user_id);
  end if;
  return new;
end $$;

drop trigger if exists fill_team_id on public.whatsapp_chats;
create trigger fill_team_id before insert on public.whatsapp_chats
  for each row execute function public.fill_team_id_from_workspace();

drop trigger if exists fill_team_id on public.whatsapp_messages;
create trigger fill_team_id before insert on public.whatsapp_messages
  for each row execute function public.fill_team_id_from_workspace();
