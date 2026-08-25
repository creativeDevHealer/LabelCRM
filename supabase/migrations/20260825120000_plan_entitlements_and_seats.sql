-- ============================================================================
-- Plan entitlements, seat billing, cancellation/retention, walkthrough state.
--
-- Dev Corrections §7-§19. Everything the go-to-market spec needs the DATABASE
-- to know, in one migration:
--
--   1. billing_period_start()       -- when the current billing month opened,
--                                      so a "10 per month" quota has a month.
--   2. billing_usage_counters       -- monthly consumption that must NOT be
--                                      refunded by deleting the thing you used.
--   3. billing_plan_limit_overrides -- §8.5/§8.6 "configurable ... without
--                                      changing the architecture".
--   4. billing_subscriptions.seats  -- §10/§12 paid seats.
--   5. subscription_cancellations   -- §14 cancellation survey storage.
--   6. profiles.walkthrough_*       -- §17/§19 tutorial state.
--
-- Absolute quotas (contacts / active tasks / active projects) get NO table
-- here on purpose: they are a live row count, so counting the rows is both
-- cheaper and impossible to drift out of sync. Only the monthly ratchets need
-- storage of their own.
-- ============================================================================

/* ==========================================================================
 * 1 - The billing month
 *
 * §8.4: "This quota resets each billing month." Not the calendar month: a
 * team that subscribed on the 20th expects their allowance to turn over on
 * the 20th, and a calendar reset would hand a late-month subscriber a second
 * full month's quota days after they paid.
 *
 * Anchored on the subscription row's creation day, clamped into short months
 * so a 31st anchor lands on Feb 28/29 rather than vanishing. Teams with no
 * subscription (grace grants) fall back to the 1st.
 * ======================================================================== */

create or replace function public.billing_period_start(p_team_id uuid)
returns date
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_anchor integer;
  v_today  date := (timezone('utc', now()))::date;
  v_month  date := date_trunc('month', (timezone('utc', now())))::date;
  v_start  date;
begin
  select extract(day from (s.created_at at time zone 'utc'))::integer
    into v_anchor
    from public.billing_subscriptions s
   where s.team_id = p_team_id;

  v_anchor := coalesce(v_anchor, 1);

  -- The anchor day inside the current month, clamped to its last day.
  v_start := v_month + (least(
    v_anchor,
    extract(day from (v_month + interval '1 month - 1 day'))::integer
  ) - 1);

  -- Anchor has not come round yet this month, so we are still inside the
  -- period that opened last month. Clamp again: it may be a shorter month.
  if v_start > v_today then
    v_month := (v_month - interval '1 month')::date;
    v_start := v_month + (least(
      v_anchor,
      extract(day from (v_month + interval '1 month - 1 day'))::integer
    ) - 1);
  end if;

  return v_start;
end;
$$;

comment on function public.billing_period_start(uuid) is
  'Start date of the current billing month for a team, anchored on the '
  'subscription creation day (the 1st when there is no subscription).';

revoke all on function public.billing_period_start(uuid) from public;
grant execute on function public.billing_period_start(uuid) to authenticated;

/* ==========================================================================
 * 2 - Monthly usage counters
 *
 * One row per (team, metric, billing month). Only metrics whose consumption
 * is a one-way ratchet live here:
 *
 *   documents_monthly  - §8.4. Sending a document for signature spends the
 *                        allowance; deleting the document afterwards must not
 *                        give it back, or the quota is trivially defeated.
 *   broadcasts_monthly - §8.5, counted in RECIPIENTS rather than sends. A
 *                        broadcast is one button press to 5,000 people; both
 *                        the cost and the abuse surface are per recipient.
 *   ai_monthly         - §8.6, counted in assistant turns. Tracked separately
 *                        from everything else precisely because it is the one
 *                        that spends tokens.
 * ======================================================================== */

create table if not exists public.billing_usage_counters (
  team_id      uuid    not null references public.teams (id) on delete cascade,
  metric       text    not null,
  period_start date    not null,
  used         integer not null default 0,
  updated_at   timestamptz not null default timezone('utc', now()),
  primary key (team_id, metric, period_start),
  constraint billing_usage_counters_metric_check
    check (metric in ('documents_monthly', 'broadcasts_monthly', 'ai_monthly')),
  constraint billing_usage_counters_used_nonneg check (used >= 0)
);

comment on table public.billing_usage_counters is
  'Per-team consumption of the monthly-reset quotas, one row per billing '
  'month. Written only through consume_team_usage().';

alter table public.billing_usage_counters enable row level security;

-- Readable by the team so the UI can render "8 of 10 this month"; writable by
-- nobody. Every increment goes through the security-definer rpc below, which
-- is what makes the limit un-bypassable from a crafted client request.
drop policy if exists billing_usage_counters_select_team
  on public.billing_usage_counters;
create policy billing_usage_counters_select_team
  on public.billing_usage_counters
  for select to authenticated
  using (
    public.user_owns_team(billing_usage_counters.team_id)
    or public.user_is_team_member(billing_usage_counters.team_id)
  );

/* ==========================================================================
 * 3 - Per-team limit overrides
 *
 * §8.5 asks that the growth-tier broadcast quota "be configurable so that we
 * can adjust it later without changing the architecture", and §8.6 says the
 * same of the AI quotas. The plan defaults live in code
 * (lib/entitlements/plans.ts) because the pricing cards have to render them;
 * this table is the escape hatch that lets support raise a specific
 * customer's ceiling -- or lower an abusive one -- without a deploy.
 *
 * A null limit_value means unlimited for that metric, so an override can
 * grant as well as cap.
 * ======================================================================== */

create table if not exists public.billing_plan_limit_overrides (
  team_id     uuid not null references public.teams (id) on delete cascade,
  metric      text not null,
  limit_value integer,
  note        text not null default '',
  created_at  timestamptz not null default timezone('utc', now()),
  primary key (team_id, metric),
  constraint billing_plan_limit_overrides_metric_check
    check (metric in (
      'contacts', 'tasks', 'projects',
      'documents_monthly', 'broadcasts_monthly', 'ai_monthly'
    )),
  constraint billing_plan_limit_overrides_nonneg
    check (limit_value is null or limit_value >= 0)
);

comment on table public.billing_plan_limit_overrides is
  'Support-managed per-team quota overrides. An absent row means "use the '
  'plan default from lib/entitlements/plans.ts"; a null limit_value means '
  'unlimited.';

alter table public.billing_plan_limit_overrides enable row level security;

-- Read-only to the team (the UI shows the effective limit, which may be an
-- override). Only the service role writes, i.e. the Super Admin console.
drop policy if exists billing_plan_limit_overrides_select_team
  on public.billing_plan_limit_overrides;
create policy billing_plan_limit_overrides_select_team
  on public.billing_plan_limit_overrides
  for select to authenticated
  using (
    public.user_owns_team(billing_plan_limit_overrides.team_id)
    or public.user_is_team_member(billing_plan_limit_overrides.team_id)
  );

/* ==========================================================================
 * 4 - Read the current period's usage
 * ======================================================================== */

-- All three monthly counters for the team's current billing month, with zeros
-- for metrics not yet touched. Membership is checked inside, mirroring
-- billing_grace(), so a member can resolve the team's usage without holding a
-- select grant on the table itself.
create or replace function public.team_usage(p_team_id uuid)
returns table (
  metric       text,
  used         integer,
  period_start date
)
language sql
stable
security definer
set search_path = public
as $$
  select m.metric,
         coalesce(c.used, 0)::integer,
         public.billing_period_start(p_team_id)
    from (values ('documents_monthly'), ('broadcasts_monthly'), ('ai_monthly'))
           as m (metric)
    left join public.billing_usage_counters c
           on c.team_id = p_team_id
          and c.metric = m.metric
          and c.period_start = public.billing_period_start(p_team_id)
   where public.user_owns_team(p_team_id)
      or public.user_is_team_member(p_team_id);
$$;

revoke all on function public.team_usage(uuid) from public;
grant execute on function public.team_usage(uuid) to authenticated;

/* ==========================================================================
 * 5 - Spend against a monthly quota
 *
 * The UPDATE's where-clause is the enforcement, not a prior SELECT: two
 * concurrent requests that both read "9 of 10 used" would otherwise both be
 * allowed through. Here the second one's predicate fails and it comes back
 * allowed = false.
 *
 * p_limit null means no ceiling. Callers pass either the plan quota or, for
 * an unlimited plan, the §6 fair-use ceiling -- the decision of which lives in
 * application code so the pricing cards and the enforcement share it.
 *
 * A negative p_amount refunds, bypassing the ceiling (giving allowance back can
 * never exceed it) and clamping at zero.
 *
 * Unlike consume_billing_grace_action(), the action that crosses the line is
 * REFUSED rather than allowed through. A grace action is a generic write we
 * would rather not abort mid-flow; this is a specific, named allowance the
 * user was shown a number for, and letting an 11th document through on a plan
 * that advertises 10 makes the advertised number a lie.
 * ======================================================================== */

create or replace function public.consume_team_usage(
  p_team_id uuid,
  p_metric  text,
  p_amount  integer,
  p_limit   integer
)
returns table (allowed boolean, used integer, period_start date)
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_period date;
  v_used   integer;
begin
  if p_amount is null or p_amount = 0 then
    return query select false, 0, null::date;
    return;
  end if;

  if not (public.user_owns_team(p_team_id)
          or public.user_is_team_member(p_team_id)) then
    return query select false, 0, null::date;
    return;
  end if;

  v_period := public.billing_period_start(p_team_id);

  -- Materialise the row first so the guarded UPDATE below has something to
  -- act on; an upsert with the limit in its where-clause cannot distinguish
  -- "over quota" from "the row did not exist yet".
  insert into public.billing_usage_counters (team_id, metric, period_start, used)
  values (p_team_id, p_metric, v_period, 0)
  on conflict (team_id, metric, period_start) do nothing;

  -- A NEGATIVE amount is a refund: the caller charged for work that then
  -- could not happen (a broadcast whose insert failed, say). Clamped at zero
  -- rather than allowed to hit the `used >= 0` constraint, because a
  -- best-effort refund must never raise — it runs after the action it is
  -- compensating for has already returned.
  update public.billing_usage_counters c
     set used = case
           when p_amount < 0 then greatest(0, c.used + p_amount)
           else c.used + p_amount
         end,
         updated_at = timezone('utc', now())
   where c.team_id = p_team_id
     and c.metric = p_metric
     and c.period_start = v_period
     and (p_amount < 0 or p_limit is null or c.used + p_amount <= p_limit)
  returning c.used into v_used;

  if v_used is null then
    -- Refused. Report the untouched figure so the caller can say how much of
    -- the allowance is actually left.
    select c.used into v_used
      from public.billing_usage_counters c
     where c.team_id = p_team_id
       and c.metric = p_metric
       and c.period_start = v_period;
    return query select false, coalesce(v_used, 0), v_period;
    return;
  end if;

  return query select true, v_used, v_period;
end;
$$;

revoke all on function public.consume_team_usage(uuid, text, integer, integer)
  from public;
grant execute on function public.consume_team_usage(uuid, text, integer, integer)
  to authenticated;

/* ==========================================================================
 * 6 - Seats (§10, §12)
 *
 * `seats` is the quantity BILLED, kept on the subscription rather than
 * recomputed from the roster at read time, because it has to match what the
 * payment provider was last told. The roster is the INPUT to that number (the
 * count of team_members with status='active'); this column is the number we
 * actually charged for, and a divergence between the two is precisely the
 * signal that a proration is due.
 * ======================================================================== */

alter table public.billing_subscriptions
  add column if not exists seats integer not null default 1;

alter table public.billing_subscriptions
  drop constraint if exists billing_subscriptions_seats_positive;
alter table public.billing_subscriptions
  add constraint billing_subscriptions_seats_positive check (seats >= 1);

comment on column public.billing_subscriptions.seats is
  'Active users billed for. One is included in the plan price; each further '
  'seat costs SEAT_PRICE_MONTHLY (Dev Corrections §10).';

/* §16 - the retention free month is once per subscription, ever. A boolean on
   the subscription (not a counter, not a date) because the rule is binary and
   this table is already the thing that survives a plan change. */
alter table public.billing_subscriptions
  add column if not exists retention_free_month_used boolean not null default false;

comment on column public.billing_subscriptions.retention_free_month_used is
  'True once the team has accepted the §15 free-month retention offer. Never '
  'cleared -- the offer is not shown a second time.';

/* ==========================================================================
 * 7 - Cancellation survey (§13, §14)
 *
 * One row per cancellation ATTEMPT, not per completed cancellation: the whole
 * point of §15 is that some attempts end with the customer staying, and the
 * retention funnel is unmeasurable if those rows are never written. Hence
 * final_cancelled defaulting to false and being flipped later.
 * ======================================================================== */

create table if not exists public.subscription_cancellations (
  id                 uuid primary key default gen_random_uuid(),
  team_id            uuid not null references public.teams (id) on delete cascade,
  user_id            uuid not null references auth.users (id) on delete cascade,
  plan_id            text not null default '',
  reason             text not null default '',
  feedback           text not null default '',
  retention_offered  boolean not null default false,
  retention_accepted boolean not null default false,
  final_cancelled    boolean not null default false,
  created_at         timestamptz not null default timezone('utc', now()),
  resolved_at        timestamptz
);

comment on table public.subscription_cancellations is
  'Dev Corrections §14 -- cancellation survey answers plus the outcome of the '
  '§15 retention offer. One row per attempt, including retained attempts.';

create index if not exists subscription_cancellations_team_idx
  on public.subscription_cancellations (team_id, created_at desc);

alter table public.subscription_cancellations enable row level security;

-- Only the owner can cancel (resolveBillingTeam enforces the same rule in the
-- action layer), so only the owner can read or write these rows.
drop policy if exists subscription_cancellations_select_owner
  on public.subscription_cancellations;
create policy subscription_cancellations_select_owner
  on public.subscription_cancellations
  for select to authenticated
  using (public.user_owns_team(subscription_cancellations.team_id));

drop policy if exists subscription_cancellations_insert_owner
  on public.subscription_cancellations;
create policy subscription_cancellations_insert_owner
  on public.subscription_cancellations
  for insert to authenticated
  with check (
    public.user_owns_team(subscription_cancellations.team_id)
    and subscription_cancellations.user_id = auth.uid()
  );

drop policy if exists subscription_cancellations_update_owner
  on public.subscription_cancellations;
create policy subscription_cancellations_update_owner
  on public.subscription_cancellations
  for update to authenticated
  using (public.user_owns_team(subscription_cancellations.team_id))
  with check (public.user_owns_team(subscription_cancellations.team_id));

/* ==========================================================================
 * 8 - Walkthroughs (§17, §19)
 *
 * Per USER, not per team: a tutorial is about what this person has already
 * been shown, and a new hire joining an established workspace still needs the
 * tour their colleagues dismissed months ago.
 *
 * walkthrough_state is a jsonb map rather than a column per tour, so §17's
 * "contextual walkthrough when they visit another major screen for the first
 * time" can gain screens without a migration.
 * ======================================================================== */

alter table public.profiles
  add column if not exists walkthroughs_disabled boolean not null default false;

alter table public.profiles
  add column if not exists walkthrough_state jsonb not null default '{}'::jsonb;

comment on column public.profiles.walkthroughs_disabled is
  'Dev Corrections §19 -- the user chose to stop seeing guided tours. '
  'Suppresses every automatic walkthrough, including on screens they have '
  'never opened before.';

comment on column public.profiles.walkthrough_state is
  'Map of walkthrough id -> ISO completion timestamp. Presence of a key means '
  '"already shown", so a tour is never repeated automatically.';
