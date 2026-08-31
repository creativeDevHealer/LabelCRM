-- WhatsApp inbox: groups, favourites, CRM contact matching, auto-sync state.
-- QA 31/08 §13, §14, §18, §19–§24.
--
-- Five independent pieces, all of them schema the UI work needs:
--
--   1. `normalise_il_phone()` + `contacts.phone_normalised` — §19's "compare
--      the WhatsApp phone number with the phone numbers stored in CRM
--      Contacts". WhatsApp addresses conversations as bare international
--      digits ("972501234567"); `contacts.phone` is free text a human typed
--      ("050-123-4567", "+972 50 123 4567"). Those never match with `=`, so
--      the comparison needs a canonical form on both sides.
--   2. `whatsapp_chats.is_group` — §14.
--   3. `whatsapp_chats.is_favorite` — §18 ("the favorite state should be saved").
--   4. `whatsapp_messages.sender_name` — who spoke, which only matters once
--      group chats exist (§14): in a 1:1 thread the sender is the chat.
--   5. `whatsapp_sync_state` — §13's automatic sync needs somewhere to record
--      when it last ran, or opening the screen twice in a minute re-walks the
--      whole phone.

/* ===========================================================================
 * STEP 1 — canonical phone form, shared by both sides of the §19 match
 * ========================================================================= */

/**
 * Israeli-leaning normaliser: returns bare international digits with no '+',
 * which is exactly the shape `whatsapp_chats.phone` already stores (see
 * `phoneFromChatId` / `phoneToChatId` in lib/waha).
 *
 *   "050-123-4567"      → "972501234567"
 *   "+972 50 123 4567"  → "972501234567"
 *   "00972501234567"    → "972501234567"
 *   "501234567"         → "972501234567"
 *   "+1 415 555 0100"   → "14155550100"   (left alone — not an IL number)
 *
 * IMMUTABLE because a generated column requires it. It is genuinely immutable:
 * the output depends only on the input, with no locale or session state.
 *
 * A deliberately conservative normaliser. It never invents a country code for
 * a number long enough to already have one, because a wrong match here does
 * something worse than failing to match: it attaches a stranger's WhatsApp
 * conversation to a CRM contact.
 */
create or replace function public.normalise_il_phone(raw text)
returns text
language sql
immutable
parallel safe
as $$
  with digits as (
    select regexp_replace(coalesce(raw, ''), '[^0-9]', '', 'g') as d
  ),
  trimmed as (
    -- International access prefix, if the user typed one.
    select case when d like '00%' then substring(d from 3) else d end as d
      from digits
  )
  select case
           when d = ''                        then null
           -- National form: 0XXXXXXXXX → 972XXXXXXXXX
           when d like '0%'                   then '972' || substring(d from 2)
           -- Already international.
           when d like '972%'                 then d
           -- Bare 9-digit subscriber number, no leading zero.
           when length(d) = 9                 then '972' || d
           else d
         end
    from trimmed;
$$;

comment on function public.normalise_il_phone(text) is
  'QA 31/08 §19 — canonical bare-international digits, matching the form '
  'whatsapp_chats.phone stores, so a CRM contact can be matched to a chat.';

/* ===========================================================================
 * STEP 2 — contacts get the canonical form as a stored generated column
 * ========================================================================= */

-- Generated rather than a trigger-maintained column: it cannot drift from
-- `phone`, needs no backfill on every future write path (form, drawer, Excel
-- import, lead webhook, the assistant, the public API), and is indexable.
alter table public.contacts
  add column if not exists phone_normalised text
  generated always as (public.normalise_il_phone(phone)) stored;

comment on column public.contacts.phone_normalised is
  'Canonical form of `phone` for WhatsApp chat matching (QA 31/08 §19). '
  'Generated — never write to it directly.';

-- The §19 lookup is "these ~100 chat phone numbers, inside my team".
create index if not exists contacts_team_phone_normalised_idx
  on public.contacts (team_id, phone_normalised)
  where phone_normalised is not null;

/* ===========================================================================
 * STEP 3 — group chats (§14) and favourites (§18)
 * ========================================================================= */

alter table public.whatsapp_chats
  add column if not exists is_group boolean not null default false;

alter table public.whatsapp_chats
  add column if not exists is_favorite boolean not null default false;

comment on column public.whatsapp_chats.is_group is
  'QA 31/08 §14 — WhatsApp addresses group conversations as <id>@g.us. Stored '
  'as a column rather than re-derived from chat_id on every read so the '
  'All | Private | Groups filter is an indexed predicate.';

comment on column public.whatsapp_chats.is_favorite is
  'QA 31/08 §18. Per team, not per user: the inbox itself is shared by every '
  'member of the workspace, so a starred conversation is starred for the team '
  'the same way an unread count is.';

-- Backfill. Group rows should not exist yet (the webhook dropped them before
-- this change), but a chat could have been created by an earlier build.
update public.whatsapp_chats
   set is_group = true
 where chat_id like '%@g.us'
   and is_group = false;

-- A group id is not a phone number, and anything previously derived from one
-- is wrong. Clearing it stops a bogus number matching a real CRM contact.
update public.whatsapp_chats
   set phone = null
 where is_group = true
   and phone is not null;

create index if not exists whatsapp_chats_team_favorite_idx
  on public.whatsapp_chats (team_id, is_favorite, last_message_at desc)
  where is_favorite;

/* ===========================================================================
 * STEP 4 — who sent it (only meaningful in a group)
 * ========================================================================= */

alter table public.whatsapp_messages
  add column if not exists sender_name text;

comment on column public.whatsapp_messages.sender_name is
  'Push name of the individual sender. Null in 1:1 chats, where the sender is '
  'the conversation; populated for group messages so the thread can attribute '
  'each line (QA 31/08 §14).';

/* ===========================================================================
 * STEP 5 — let the app toggle a favourite, and nothing else
 * ========================================================================= */

-- Follows the pattern the original migration established for `unread_count`:
-- an RLS policy alone permits rewriting message text, display names and
-- timestamps, so the write surface is narrowed with a column-level grant and
-- RLS decides only WHICH ROWS. The existing "team_mark_read" UPDATE policy
-- already scopes rows to writable_team_ids('contacts') and covers this too.
grant update (unread_count, is_favorite) on public.whatsapp_chats to authenticated;

/* ===========================================================================
 * STEP 6 — automatic history sync bookkeeping (§13)
 * ========================================================================= */

/**
 * §13 replaces the manual "ייבוא היסטוריה" button with a sync that runs
 * whenever the WhatsApp screen is opened. Opening a screen is something users
 * do constantly — tab back, navigate away and return, refresh — and each run
 * walks up to 100 conversations through the WAHA server. Without a record of
 * when it last ran, "on open" becomes "on every open" and turns a page visit
 * into a minute of upstream traffic.
 *
 * One row per workspace, written only by the service-role importer. Readable
 * by the team so the UI can show "last synced" honestly.
 */
create table if not exists public.whatsapp_sync_state (
  workspace_user_id     uuid primary key
                          references auth.users(id) on delete cascade,
  team_id               uuid references public.teams(id) on delete cascade,
  last_history_sync_at  timestamptz,
  -- Set while a sync is running so two tabs opening at once do not both start
  -- one. Cleared on completion; treated as stale after a few minutes so a
  -- crashed run cannot wedge syncing forever.
  sync_started_at       timestamptz,
  updated_at            timestamptz not null default now()
);

alter table public.whatsapp_sync_state enable row level security;

drop policy if exists "team_select" on public.whatsapp_sync_state;
create policy "team_select" on public.whatsapp_sync_state for select
  using (team_id in (select public.readable_team_ids('contacts')));

revoke insert, update, delete on public.whatsapp_sync_state from authenticated;

drop trigger if exists fill_team_id on public.whatsapp_sync_state;
create trigger fill_team_id before insert on public.whatsapp_sync_state
  for each row execute function public.fill_team_id_from_workspace();
