/*
 * Test workspaces — kept out of the Super Admin console's numbers.
 *
 * The team's own test sign-ups and trials ("dfgdgf", "אחד שתיים שלוש", the
 * Oct 14–15 test checkouts) were counted as customers, so the dashboard,
 * funnel and revenue figures could not be trusted. Nothing is deleted: a test
 * workspace is only excluded from the console's metrics and hidden from its
 * customer list by default.
 *
 * A workspace is a test workspace when:
 *   - an admin marked it one (`test_override = true`), or
 *   - nobody decided (`test_override is null`) and its owner is internal: a
 *     super-admin email, or an address at one of our own domains.
 * `test_override = false` marks an internal-owned workspace as real.
 *
 * The rule lives only in `super_admin_test_team_ids()`. The console's
 * TypeScript reads the same set through it, and the aggregate functions below
 * exclude it, so the list and every number agree.
 */

alter table public.teams
  add column if not exists test_override boolean;

comment on column public.teams.test_override is
  'Super Admin: true = test workspace, false = real customer, null = decide '
  'automatically (internal owner → test). See super_admin_test_team_ids().';

create or replace function public.super_admin_test_team_ids()
returns setof uuid
language sql stable security definer
set search_path = public
as $$
  select t.id
    from public.teams t
    left join auth.users u on u.id = t.owner_user_id
   where coalesce(
           t.test_override,
           split_part(lower(u.email), '@', 2) in ('evolize.io', 'uselabel.io', 'dply.co')
           or exists (
             select 1
               from public.super_admins s
              where lower(trim(s.email)) = lower(u.email)
                and s.revoked_at is null
           ),
           false
         )
$$;

/* --------------------------------------------------------------------------
 * The console's aggregates, now excluding test workspaces. Same signatures as
 * 20260811120000_super_admin.sql, so `create or replace` swaps the bodies.
 * Events with no workspace (landing-page and signup-start beacons, recorded
 * before an account exists) cannot belong to a test workspace and still count.
 * ------------------------------------------------------------------------ */

create or replace function public.super_admin_feature_usage(
  p_from timestamptz,
  p_to   timestamptz
)
returns table (
  feature     text,
  workspaces  bigint,
  users       bigint,
  usage_count bigint
)
language sql stable security definer
set search_path = public
as $$
  select e.feature,
         count(distinct e.team_id),
         count(distinct e.user_id),
         count(*)
    from public.analytics_events e
   where e.feature <> ''
     and e.created_at >= p_from
     and e.created_at <= p_to
     and (e.team_id is null
          or e.team_id not in (select public.super_admin_test_team_ids()))
   group by e.feature
$$;

create or replace function public.super_admin_event_counts(
  p_from timestamptz,
  p_to   timestamptz
)
returns table (
  event_type text,
  events     bigint,
  workspaces bigint,
  users      bigint
)
language sql stable security definer
set search_path = public
as $$
  select e.event_type,
         count(*),
         count(distinct e.team_id),
         count(distinct e.user_id)
    from public.analytics_events e
   where e.created_at >= p_from
     and e.created_at <= p_to
     and (e.team_id is null
          or e.team_id not in (select public.super_admin_test_team_ids()))
   group by e.event_type
$$;

create or replace function public.super_admin_activity_counts(
  p_from timestamptz,
  p_to   timestamptz
)
returns table (
  active_workspaces bigint,
  active_users      bigint
)
language sql stable security definer
set search_path = public
as $$
  select count(distinct e.team_id), count(distinct e.user_id)
    from public.analytics_events e
   where e.meaningful = true
     and e.created_at >= p_from
     and e.created_at <= p_to
     and (e.team_id is null
          or e.team_id not in (select public.super_admin_test_team_ids()))
$$;

create or replace function public.super_admin_ai_actions(
  p_from timestamptz,
  p_to   timestamptz
)
returns table (action text, uses bigint)
language sql stable security definer
set search_path = public
as $$
  select coalesce(e.metadata ->> 'action', 'other'), count(*)
    from public.analytics_events e
   where e.event_type = 'ai_used'
     and e.created_at >= p_from
     and e.created_at <= p_to
     and (e.team_id is null
          or e.team_id not in (select public.super_admin_test_team_ids()))
   group by 1
   order by 2 desc
   limit 10
$$;

/* Same lockdown as every console function: these read across all tenants. */
do $$
declare fn text;
begin
  foreach fn in array array[
    'super_admin_test_team_ids()',
    'super_admin_feature_usage(timestamptz, timestamptz)',
    'super_admin_event_counts(timestamptz, timestamptz)',
    'super_admin_activity_counts(timestamptz, timestamptz)',
    'super_admin_ai_actions(timestamptz, timestamptz)'
  ] loop
    execute format(
      'revoke execute on function public.%s from public, anon, authenticated', fn);
    execute format(
      'grant execute on function public.%s to service_role', fn);
  end loop;
end $$;
