-- ============================================================================
-- "Skip and pay later" — a metered grace grant for teams that imported a CRM.
--
-- The onboarding paywall lands immediately after the user hands us their
-- customer spreadsheet, which reads as "we took your data, now pay to see it".
-- A team that actually imported contacts may instead skip payment and enter
-- the product, with access metered rather than free-forever.
--
-- The grant is scoped to a TEAM, like the subscription it stands in for
-- (20260806120000_team_scoped_billing.sql). Consequences that are deliberate:
--   - members of a granted team work under the grant, exactly as they work
--     under the owner's subscription. They can never create one: the grant is
--     issued from the onboarding plan step, which invited users never see.
--   - one grant per team, ever. `exhausted_at` is a tombstone, not a reset —
--     re-running onboarding cannot mint a second grace period.
--
-- Metering is two-dimensional because either alone leaves a hole: an action
-- budget alone never expires for an idle team, and a deadline alone lets a
-- team migrate their whole business in for free inside the window.
--
-- Eligibility is re-derived here from the team's own contact rows rather than
-- trusted from the caller. The client that asks for a grant is the same client
-- that would benefit from lying about having imported anything.
-- ============================================================================

create table if not exists public.billing_grace_grants (
  team_id            uuid primary key references public.teams (id) on delete cascade,
  granted_to_user_id uuid not null references auth.users (id) on delete cascade,
  -- Contacts in the team when the grant was issued — the evidence of import
  -- that justified it, kept for support/audit rather than enforcement.
  imported_contacts  integer not null,
  actions_used       integer not null default 0,
  action_limit       integer not null,
  granted_at         timestamptz not null default timezone('utc', now()),
  expires_at         timestamptz not null,
  -- Set the moment the budget or the deadline runs out. Never cleared.
  exhausted_at       timestamptz,
  constraint billing_grace_grants_limit_positive check (action_limit > 0)
);

comment on table public.billing_grace_grants is
  'One row per team, ever. Grants temporary CRM access to a team that imported '
  'a CRM spreadsheet during onboarding and chose to pay later. Metered by '
  'actions_used/action_limit and by expires_at, whichever runs out first.';

create index if not exists billing_grace_grants_user_idx
  on public.billing_grace_grants (granted_to_user_id);

alter table public.billing_grace_grants enable row level security;

-- Readable by the team, writable by nobody: every mutation below runs through
-- a security-definer rpc that re-checks eligibility. A direct update would
-- otherwise let a member reset their own counter.
drop policy if exists billing_grace_grants_select_team on public.billing_grace_grants;
create policy billing_grace_grants_select_team
  on public.billing_grace_grants
  for select to authenticated
  using (
    exists (
      select 1 from public.teams t
       where t.id = billing_grace_grants.team_id
         and t.owner_user_id = auth.uid()
    )
    or exists (
      select 1 from public.team_memberships m
       where m.team_id = billing_grace_grants.team_id
         and m.user_id = auth.uid()
    )
  );

/* -------------------------------------------------------------------------- */
/* Issue a grant                                                              */
/* -------------------------------------------------------------------------- */

-- Called from the onboarding plan step when the user picks "skip and pay
-- later". Returns true only for the call that actually created the grant, so a
-- double-submit or a replayed request cannot extend an existing one.
--
-- The team is resolved here rather than taken as an argument: onboarding runs
-- before any team switching, so the only team this can mean is the caller's
-- own. That also removes the possibility of pointing the grant at a team the
-- caller merely belongs to.
create or replace function public.grant_billing_grace(
  p_action_limit integer,
  p_grace_days   integer
)
returns boolean
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_user     uuid := auth.uid();
  v_team     uuid;
  v_contacts integer;
  v_inserted integer;
begin
  if v_user is null then
    return false;
  end if;
  if p_action_limit is null or p_action_limit <= 0
     or p_grace_days is null or p_grace_days <= 0 then
    return false;
  end if;

  -- Owned team only. A member of someone else's team has no business holding
  -- a grant, and their access already comes from that team's row.
  v_team := public.personal_team_id(v_user);
  if v_team is null then
    return false;
  end if;

  -- The import is the whole justification for the grant. No contacts, no
  -- grant — those users go through the normal paywall.
  select count(*) into v_contacts
    from public.contacts c
   where c.team_id = v_team;
  if v_contacts = 0 then
    return false;
  end if;

  -- A team that already has access does not need one, and issuing it would
  -- burn the team's single lifetime grant for nothing.
  if exists (
    select 1 from public.billing_subscriptions s
     where s.team_id = v_team
       and s.is_active
       and s.access_level in ('active', 'trial')
       and (s.expires_at is null or s.expires_at > timezone('utc', now()))
  ) then
    return false;
  end if;

  insert into public.billing_grace_grants (
    team_id, granted_to_user_id, imported_contacts, action_limit, expires_at
  )
  values (
    v_team, v_user, v_contacts, p_action_limit,
    timezone('utc', now()) + make_interval(days => p_grace_days)
  )
  on conflict (team_id) do nothing;

  get diagnostics v_inserted = row_count;
  return v_inserted > 0;
end;
$$;

revoke all on function public.grant_billing_grace(integer, integer) from public;
grant execute on function public.grant_billing_grace(integer, integer) to authenticated;

/* -------------------------------------------------------------------------- */
/* Read a grant                                                               */
/* -------------------------------------------------------------------------- */

-- Mirrors team_subscription(): the membership check inside is what authorises
-- the call, so a member can resolve the team's grant without selecting the
-- table. `active` is computed here so the budget/deadline rule lives in one
-- place rather than being re-derived by every caller.
create or replace function public.billing_grace(p_team_id uuid)
returns table (
  actions_used      integer,
  action_limit      integer,
  imported_contacts integer,
  granted_at        timestamptz,
  expires_at        timestamptz,
  exhausted_at      timestamptz,
  active            boolean
)
language sql
stable
security definer
set search_path = public
as $$
  select g.actions_used, g.action_limit, g.imported_contacts, g.granted_at,
         g.expires_at, g.exhausted_at,
         g.exhausted_at is null
           and g.actions_used < g.action_limit
           and g.expires_at > timezone('utc', now())
    from public.billing_grace_grants g
   where g.team_id = p_team_id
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

revoke all on function public.billing_grace(uuid) from public;
grant execute on function public.billing_grace(uuid) to authenticated;

/* -------------------------------------------------------------------------- */
/* Spend one action                                                           */
/* -------------------------------------------------------------------------- */

-- Charges one action against the budget and reports the state AFTER the
-- charge. The update is the authorisation: its where-clause re-checks the
-- membership, the budget and the deadline, so concurrent mutating requests
-- cannot spend past the limit between a read and a write.
--
-- Returns `active` = false once this call consumed the last action, which is
-- what flips the caller into the paywall. The action that crossed the line is
-- still allowed to complete — refusing it would abort work the user had
-- already started, and one extra write is cheaper than that surprise.
create or replace function public.consume_billing_grace_action(p_team_id uuid)
returns table (
  actions_used integer,
  action_limit integer,
  expires_at   timestamptz,
  active       boolean
)
language plpgsql
volatile
security definer
set search_path = public
as $$
begin
  return query
  update public.billing_grace_grants g
     set actions_used = g.actions_used + 1,
         -- Tombstone the grant on the call that exhausts it, so the paywall
         -- decision never has to recompute "was this the last one".
         exhausted_at = case
           when g.actions_used + 1 >= g.action_limit
             then timezone('utc', now())
           else g.exhausted_at
         end
   where g.team_id = p_team_id
     and g.exhausted_at is null
     and g.actions_used < g.action_limit
     and g.expires_at > timezone('utc', now())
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
  returning g.actions_used, g.action_limit, g.expires_at,
            g.exhausted_at is null;
end;
$$;

revoke all on function public.consume_billing_grace_action(uuid) from public;
grant execute on function public.consume_billing_grace_action(uuid) to authenticated;
