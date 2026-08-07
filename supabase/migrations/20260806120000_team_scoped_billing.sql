-- ============================================================================
-- Team-scoped billing.
--
-- Until now a subscription belonged to a USER: `billing_subscriptions.user_id`
-- was the primary key, and `getCurrentSubscription()` looked the caller up by
-- their own id. That made an invited team member unable to use the CRM even
-- inside a team whose owner pays, because the member holds no subscription of
-- their own.
--
-- After this migration a subscription belongs to a TEAM:
--
--   billing_subscriptions.team_id              → primary key. Access for every
--     member of the team is decided by this one row.
--   billing_subscriptions.purchased_by_user_id → who bought it / whose card is
--     on file. Renamed from `user_id` deliberately: it no longer identifies
--     the row, and the rename forces every call site to be revisited rather
--     than silently keeping the old per-user semantics.
--
-- Trials stay ONE PER PERSON (`billing_trial_grants`). Without that, a user
-- could create a team, take a 30-day trial, create another team, take another,
-- indefinitely — team-scoped subscriptions otherwise make trials farmable.
--
-- Backfill is customer-invisible: every existing subscription attaches to its
-- buyer's personal team (`personal_team_id()` = earliest team they own, the
-- same team `getCurrentTeam()` already falls back to).
-- ============================================================================

/* -------------------------------------------------------------------------- */
/* STEP 1 — billing_subscriptions.team_id                                     */
/* -------------------------------------------------------------------------- */

alter table public.billing_subscriptions
  add column if not exists team_id uuid references public.teams (id) on delete cascade;

update public.billing_subscriptions
   set team_id = public.personal_team_id(user_id)
 where team_id is null;

-- Fail loudly rather than dropping billing rows. A null here means a paying
-- user owns no team at all, which the Phase 1/2 backfills should have made
-- impossible — investigate before re-running.
do $$
declare
  orphans integer;
begin
  select count(*) into orphans
    from public.billing_subscriptions where team_id is null;
  if orphans > 0 then
    raise exception
      'team_scoped_billing: % subscription(s) have no owning team; resolve before migrating',
      orphans;
  end if;
end;
$$;

-- Two subscriptions collapsing onto one team would break the new primary key.
-- Impossible by construction (one row per user, one personal team per user,
-- one owner per team) but a silent PK failure here would be expensive.
do $$
declare
  dupes integer;
begin
  select count(*) into dupes from (
    select team_id from public.billing_subscriptions
     group by team_id having count(*) > 1
  ) d;
  if dupes > 0 then
    raise exception
      'team_scoped_billing: % team(s) map to more than one subscription', dupes;
  end if;
end;
$$;

alter table public.billing_subscriptions
  alter column team_id set not null;

/* -------------------------------------------------------------------------- */
/* STEP 2 — user_id becomes purchased_by_user_id; team_id becomes the key     */
/* -------------------------------------------------------------------------- */

do $$
begin
  if exists (
    select 1 from information_schema.columns
     where table_schema = 'public'
       and table_name = 'billing_subscriptions'
       and column_name = 'user_id'
  ) then
    alter table public.billing_subscriptions
      rename column user_id to purchased_by_user_id;
  end if;
end;
$$;

alter table public.billing_subscriptions
  drop constraint if exists billing_subscriptions_pkey;

alter table public.billing_subscriptions
  add constraint billing_subscriptions_pkey primary key (team_id);

-- "Which subscriptions did this person buy?" — settings pages and the
-- trial-eligibility check.
create index if not exists billing_subscriptions_purchaser_idx
  on public.billing_subscriptions (purchased_by_user_id);

/* -------------------------------------------------------------------------- */
/* STEP 3 — checkout sessions carry the team they provision                   */
/* -------------------------------------------------------------------------- */

-- The payment callback only sees a session id, so the team has to be recorded
-- when checkout starts. Backfilled to the buyer's personal team, matching the
-- subscription rows above.

alter table public.tranzila_checkout_sessions
  add column if not exists team_id uuid references public.teams (id) on delete cascade;

update public.tranzila_checkout_sessions
   set team_id = public.personal_team_id(user_id)
 where team_id is null;

create index if not exists tranzila_checkout_sessions_team_idx
  on public.tranzila_checkout_sessions (team_id, created_at desc);

alter table public.payplus_checkout_sessions
  add column if not exists team_id uuid references public.teams (id) on delete cascade;

update public.payplus_checkout_sessions
   set team_id = public.personal_team_id(user_id)
 where team_id is null;

create index if not exists payplus_checkout_sessions_team_idx
  on public.payplus_checkout_sessions (team_id, created_at desc);

-- Left nullable on purpose: historical sessions belonging to a since-deleted
-- team would otherwise block the migration, and a null here only means
-- "invoice history row", never "grants access".

/* -------------------------------------------------------------------------- */
/* STEP 4 — one trial per person                                              */
/* -------------------------------------------------------------------------- */

create table if not exists public.billing_trial_grants (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  team_id    uuid not null references public.teams (id) on delete cascade,
  granted_at timestamptz not null default timezone('utc', now())
);

comment on table public.billing_trial_grants is
  'One row per person, ever. Insert with ON CONFLICT DO NOTHING before starting '
  'a trial: zero rows affected means this user already consumed theirs.';

-- Anyone who has already started a trial has consumed their one grant.
insert into public.billing_trial_grants (user_id, team_id, granted_at)
select s.purchased_by_user_id, s.team_id, coalesce(s.created_at, timezone('utc', now()))
  from public.billing_subscriptions s
 where s.trial_ends_at is not null
on conflict (user_id) do nothing;

alter table public.billing_trial_grants enable row level security;

drop policy if exists billing_trial_grants_select_own on public.billing_trial_grants;
create policy billing_trial_grants_select_own
  on public.billing_trial_grants
  for select to authenticated
  using (auth.uid() = user_id);

/* -------------------------------------------------------------------------- */
/* STEP 5 — RLS                                                               */
/* -------------------------------------------------------------------------- */

-- Direct table reads stay narrow: the buyer and the team owner only. Members
-- must NOT be able to select this table directly — the row carries live card
-- tokens (`tranzila_token`, `payplus_token`), and RLS grants whole rows, so a
-- crafted PostgREST select would hand a member the owner's charging
-- credentials. Members read through team_subscription() below instead.
drop policy if exists billing_subscriptions_select_own on public.billing_subscriptions;
drop policy if exists billing_subscriptions_select_team on public.billing_subscriptions;

create policy billing_subscriptions_select_team
  on public.billing_subscriptions
  for select to authenticated
  using (
    auth.uid() = purchased_by_user_id
    or exists (
      select 1 from public.teams t
       where t.id = billing_subscriptions.team_id
         and t.owner_user_id = auth.uid()
    )
  );

-- Sessions remain buyer-scoped; team members have no business reading each
-- other's payment attempts.
drop policy if exists tranzila_checkout_sessions_select_own
  on public.tranzila_checkout_sessions;
create policy tranzila_checkout_sessions_select_own
  on public.tranzila_checkout_sessions
  for select to authenticated
  using (auth.uid() = user_id);

/* -------------------------------------------------------------------------- */
/* STEP 6 — the member-safe read path                                         */
/* -------------------------------------------------------------------------- */

-- Returns exactly the fields the access gate and the UI need, and nothing
-- else — no card tokens, no sync_payload. Security-definer so a member can
-- resolve the owner's subscription without being able to read the row; the
-- membership check inside is what authorises the call.
create or replace function public.team_subscription(p_team_id uuid)
returns table (
  plan_id                text,
  cadence                text,
  access_level           text,
  is_active              boolean,
  trial_active           boolean,
  will_renew             boolean,
  period_type            text,
  amount                 numeric,
  currency               text,
  expires_at             timestamptz,
  trial_ends_at          timestamptz,
  last_transaction_index text,
  card_last4             text,
  card_brand             text
)
language sql
stable
security definer
set search_path = public
as $$
  select s.plan_id, s.cadence, s.access_level, s.is_active, s.trial_active,
         s.will_renew, s.period_type, s.amount, s.currency, s.expires_at,
         s.trial_ends_at, s.last_transaction_index, s.card_last4, s.card_brand
    from public.billing_subscriptions s
   where s.team_id = p_team_id
     and (
       exists (
         select 1 from public.teams t
          where t.id = p_team_id and t.owner_user_id = auth.uid()
       )
       or exists (
         select 1 from public.team_memberships m
          where m.team_id = p_team_id and m.user_id = auth.uid()
       )
     )
$$;

revoke all on function public.team_subscription(uuid) from public;
grant execute on function public.team_subscription(uuid) to authenticated;

-- Has this person already used their one trial? Callable by the signed-in
-- user for their own id only.
create or replace function public.trial_already_used()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.billing_trial_grants g where g.user_id = auth.uid()
  )
$$;

revoke all on function public.trial_already_used() from public;
grant execute on function public.trial_already_used() to authenticated;
