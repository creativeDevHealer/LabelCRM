-- ============================================================================
-- SUPER ADMIN — Label's SaaS management console.
--
-- Spec: "Label CRM – Super Admin Specification" (Dev / Corrections doc 5).
--
-- What this migration installs:
--
--   §3  super_admins                    — server-side access whitelist.
--   §4  super_admin_otp_codes           — 2FA one-time codes (email OTP).
--       super_admin_sessions            — verified admin sessions.
--   §5  super_admin_login_attempts      — every admin login attempt.
--   §6  super_admin_audit_log           — every meaningful admin action,
--                                         with before → after values.
--   §23 super_admin_impersonations      — "View Workspace" (read-only) and
--   §24                                   "Login as Admin" (read/write).
--   §27 announcements                   — global system announcements.
--   §29 announcement_dismissals         — per-user dismissal state.
--   §41 analytics_events                — product/marketing event stream.
--
-- Plus lifecycle columns the console needs and existing tables don't have:
--   teams.status / disabled_at / disabled_by      (§26 Disable Workspace)
--   billing_subscriptions.cancelled_at            (§15 churn, §20 columns)
--
-- ── How impersonation stays safe ────────────────────────────────────────────
-- Every team-scoped RLS policy in this database funnels through exactly two
-- helpers, `readable_team_ids(module)` and `writable_team_ids(module)`
-- (20260710140000). Rather than bolting a service-role bypass onto the DAL —
-- which would mean auditing every query for scope leaks — impersonation is
-- expressed as one extra UNION branch inside those two helpers.
--
-- The consequence is the property §23 demands: "View Workspace" adds the team
-- to `readable_team_ids` only, so a read-only admin session physically cannot
-- write to customer data. Postgres refuses the INSERT/UPDATE/DELETE; there is
-- no UI-level honour system to bypass. "Login as Admin" (mode = 'admin') adds
-- the team to `writable_team_ids` as well.
--
-- Both branches additionally require `is_super_admin(auth.uid())`, so a stale
-- impersonation row belonging to a de-listed admin grants nothing.
-- ============================================================================

/* ========================================================================== */
/* STEP 1 — Access whitelist (§3)                                             */
/* ========================================================================== */

create table if not exists public.super_admins (
  email       text primary key,
  /* Used for SMS OTP when an SMS provider is connected (§4). Email OTP is
     the shipped fallback, so this is informational for now. */
  phone       text not null default '',
  label       text not null default '',
  created_at  timestamptz not null default now(),
  /* Soft revoke — keeps the audit trail meaningful when someone leaves. */
  revoked_at  timestamptz
);

-- Seeded from §3. Emails are compared case-insensitively everywhere, so they
-- are stored lowercase.
insert into public.super_admins (email, phone, label) values
  ('adir@dply.co',        '+972522436278', 'Adir'),
  ('evolize.io@gmail.com','+972526896944', 'Evolize'),
  ('uselabel.io@gmail.com','+972547778893','Label')
on conflict (email) do nothing;

-- Is this auth user an approved super admin? `security definer` so it can read
-- auth.users from inside RLS policies.
create or replace function public.is_super_admin(p_user_id uuid)
returns boolean
language sql stable security definer
set search_path = public, auth
as $$
  select exists (
    select 1
      from auth.users u
      join public.super_admins s on lower(s.email) = lower(u.email)
     where u.id = p_user_id
       and s.revoked_at is null
  );
$$;

/* ========================================================================== */
/* STEP 2 — 2FA: one-time codes + verified sessions (§4)                      */
/* ========================================================================== */

create table if not exists public.super_admin_otp_codes (
  id           uuid primary key default gen_random_uuid(),
  email        text not null,
  /* SHA-256 of the 6-digit code. Codes are short enough that storing them in
     the clear would make a database read equivalent to a login. */
  code_hash    text not null,
  /* 'email' today; 'sms' once an SMS provider is wired (§4). */
  method       text not null default 'email'
                 check (method in ('email', 'sms')),
  attempts     integer not null default 0,
  consumed_at  timestamptz,
  expires_at   timestamptz not null,
  created_at   timestamptz not null default now(),
  ip_address   text not null default ''
);

create index if not exists super_admin_otp_codes_lookup_idx
  on public.super_admin_otp_codes (lower(email), created_at desc);

create table if not exists public.super_admin_sessions (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users(id) on delete cascade,
  email        text not null,
  /* SHA-256 of the opaque cookie token. Same reasoning as the OTP hash. */
  token_hash   text not null unique,
  method       text not null default 'email',
  ip_address   text not null default '',
  user_agent   text not null default '',
  created_at   timestamptz not null default now(),
  expires_at   timestamptz not null,
  revoked_at   timestamptz
);

create index if not exists super_admin_sessions_user_idx
  on public.super_admin_sessions (user_id, created_at desc);

/* ========================================================================== */
/* STEP 3 — Login history (§5)                                                */
/* ========================================================================== */

create table if not exists public.super_admin_login_attempts (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid references auth.users(id) on delete set null,
  email         text not null default '',
  success       boolean not null default false,
  /* Which gate the attempt passed or failed at — 'whitelist' rejections are
     the interesting ones (someone probing /admin). */
  stage         text not null default 'verify'
                  check (stage in ('whitelist', 'code_sent', 'verify', 'signout')),
  reason        text not null default '',
  method        text not null default 'email',
  ip_address    text not null default '',
  user_agent    text not null default '',
  device        text not null default '',
  browser       text not null default '',
  session_id    uuid references public.super_admin_sessions(id) on delete set null,
  created_at    timestamptz not null default now()
);

create index if not exists super_admin_login_attempts_time_idx
  on public.super_admin_login_attempts (created_at desc);

/* ========================================================================== */
/* STEP 4 — Action / audit log (§6, §34)                                      */
/* ========================================================================== */

create table if not exists public.super_admin_audit_log (
  id                uuid primary key default gen_random_uuid(),
  admin_user_id     uuid references auth.users(id) on delete set null,
  admin_email       text not null default '',
  /* The customer workspace the action touched. Null for global actions such
     as creating an announcement. */
  team_id           uuid references public.teams(id) on delete set null,
  /* Denormalised so the log stays readable after a workspace is deleted. */
  team_name         text not null default '',
  /* The customer user affected, when the action targets a person. */
  target_user_id    uuid references auth.users(id) on delete set null,
  target_user_email text not null default '',
  action            text not null,
  object_type       text not null default '',
  object_id         text not null default '',
  /* §34 "Before → After". Free-form so any action can record its own shape. */
  before_value      jsonb,
  after_value       jsonb,
  metadata          jsonb not null default '{}'::jsonb,
  ip_address        text not null default '',
  created_at        timestamptz not null default now()
);

create index if not exists super_admin_audit_log_time_idx
  on public.super_admin_audit_log (created_at desc);
create index if not exists super_admin_audit_log_team_idx
  on public.super_admin_audit_log (team_id, created_at desc);
create index if not exists super_admin_audit_log_admin_idx
  on public.super_admin_audit_log (admin_user_id, created_at desc);

/* ========================================================================== */
/* STEP 5 — Impersonation sessions (§23, §24)                                 */
/* ========================================================================== */

create table if not exists public.super_admin_impersonations (
  id             uuid primary key default gen_random_uuid(),
  admin_user_id  uuid not null references auth.users(id) on delete cascade,
  team_id        uuid not null references public.teams(id) on delete cascade,
  /* 'view'  → read-only (§23). Grants readable_team_ids only.
     'admin' → full operate (§24). Also grants writable_team_ids. */
  mode           text not null check (mode in ('view', 'admin')),
  started_at     timestamptz not null default now(),
  expires_at     timestamptz not null default (now() + interval '2 hours'),
  ended_at       timestamptz
);

-- An admin operates in at most one customer workspace at a time. Entering a
-- second one must close the first, and this index makes that a hard rule
-- rather than a convention the app is trusted to follow.
create unique index if not exists super_admin_impersonations_one_active
  on public.super_admin_impersonations (admin_user_id)
  where ended_at is null;

create index if not exists super_admin_impersonations_team_idx
  on public.super_admin_impersonations (team_id, started_at desc);

/*
 * Teams the CURRENT user may reach through an live impersonation session.
 *
 * `p_require_write` = true narrows the result to 'admin' mode, which is what
 * makes read-only "View Workspace" enforceable in the database.
 *
 * Re-checks `is_super_admin` on every call: revoking someone from the
 * whitelist must cut their access immediately, without hunting down open
 * impersonation rows.
 */
create or replace function public.impersonated_team_ids(p_require_write boolean)
returns setof uuid
language sql stable security definer
set search_path = public
as $$
  select i.team_id
    from public.super_admin_impersonations i
   where i.admin_user_id = auth.uid()
     and i.ended_at is null
     and i.expires_at > now()
     and (p_require_write = false or i.mode = 'admin')
     and public.is_super_admin(auth.uid())
$$;

/* ========================================================================== */
/* STEP 6 — Fold impersonation into the two team-scope helpers.               */
/*                                                                            */
/* These bodies are the 20260710140000 definitions plus one UNION branch. Any  */
/* future change to team scoping must edit them here, not there.              */
/* ========================================================================== */

create or replace function public.readable_team_ids(p_module text)
returns setof uuid
language sql stable security definer
set search_path = public
as $$
  select t.id from public.teams t where t.owner_user_id = auth.uid()
  union
  select m.team_id
    from public.team_memberships m
    left join public.team_roles r on r.id = m.role_id
    where m.user_id = auth.uid()
      and coalesce(r.module_permissions ->> p_module, 'view') in ('view', 'edit')
  union
  -- Super Admin §23/§24 — both modes can read.
  select i from public.impersonated_team_ids(false) i
$$;

create or replace function public.writable_team_ids(p_module text)
returns setof uuid
language sql stable security definer
set search_path = public
as $$
  select t.id from public.teams t where t.owner_user_id = auth.uid()
  union
  select m.team_id
    from public.team_memberships m
    join public.team_roles r on r.id = m.role_id
    where m.user_id = auth.uid()
      and r.module_permissions ->> p_module = 'edit'
  union
  -- Super Admin §24 only — 'view' sessions are excluded here, which is what
  -- makes read-only mode real rather than cosmetic.
  select i from public.impersonated_team_ids(true) i
$$;

/*
 * `user_is_team_member` backs the SELECT policies on teams,
 * team_memberships and team_invitations (20260624120000). Widening it lets
 * an impersonating admin resolve the workspace itself — without this,
 * `getCurrentTeam()` returns null inside an impersonation session and the
 * customer UI renders as if no team were selected.
 *
 * Only SELECT policies reference this helper, so widening it grants no writes.
 */
create or replace function public.user_is_team_member(p_team_id uuid)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (
    select 1 from public.team_memberships
     where team_id = p_team_id and user_id = auth.uid()
  ) or exists (
    select 1 from public.impersonated_team_ids(false) i where i = p_team_id
  );
$$;

-- Roles and the roster are keyed by the OWNER's user id rather than team_id,
-- so they need their own additive impersonation policies.
drop policy if exists "impersonation_select_team_roles" on public.team_roles;
create policy "impersonation_select_team_roles" on public.team_roles
  for select using (
    exists (
      select 1
        from public.teams t
        join public.impersonated_team_ids(false) i on i = t.id
       where t.owner_user_id = team_roles.workspace_user_id
    )
  );

drop policy if exists "impersonation_select_team_members" on public.team_members;
create policy "impersonation_select_team_members" on public.team_members
  for select using (
    exists (
      select 1
        from public.teams t
        join public.impersonated_team_ids(false) i on i = t.id
       where t.owner_user_id = team_members.workspace_user_id
    )
  );

/* ========================================================================== */
/* STEP 7 — Workspace lifecycle columns (§20, §26)                            */
/* ========================================================================== */

alter table public.teams
  add column if not exists status text not null default 'active',
  add column if not exists disabled_at timestamptz,
  add column if not exists disabled_by uuid references auth.users(id) on delete set null,
  add column if not exists disabled_reason text not null default '';

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'teams_status_check'
  ) then
    alter table public.teams
      add constraint teams_status_check check (status in ('active', 'disabled'));
  end if;
end;
$$;

-- §15/§20 — churn reporting needs to know WHEN a subscription was cancelled.
-- `will_renew = false` records the fact but not the moment.
alter table public.billing_subscriptions
  add column if not exists cancelled_at timestamptz;

create index if not exists billing_subscriptions_cancelled_idx
  on public.billing_subscriptions (cancelled_at desc)
  where cancelled_at is not null;

-- Stamp the cancellation moment automatically so churn numbers are correct
-- regardless of which code path (webhook, cron, super admin) cancels.
create or replace function public.stamp_subscription_cancelled_at()
returns trigger
language plpgsql
as $$
begin
  if new.will_renew = false and coalesce(old.will_renew, true) = true
     and new.cancelled_at is null then
    new.cancelled_at := now();
  end if;
  -- Re-subscribing clears the mark so the row stops counting as churn.
  if new.will_renew = true and old.will_renew = false then
    new.cancelled_at := null;
  end if;
  return new;
end;
$$;

drop trigger if exists on_billing_subscription_cancel on public.billing_subscriptions;
create trigger on_billing_subscription_cancel
  before update on public.billing_subscriptions
  for each row execute function public.stamp_subscription_cancelled_at();

/* ========================================================================== */
/* STEP 8 — Announcements (§27–§30)                                           */
/* ========================================================================== */

create table if not exists public.announcements (
  id             uuid primary key default gen_random_uuid(),
  /* §28 — admin-only label, never shown to customers. */
  internal_name  text not null default '',
  message        text not null default '',
  cta_text       text not null default '',
  cta_url        text not null default '',
  starts_at      timestamptz,
  ends_at        timestamptz,
  allow_dismiss  boolean not null default true,
  /* §29 targeting. `audience_plans` / `audience_team_ids` qualify the
     'by_plan' and 'specific' variants. */
  audience       text not null default 'everyone'
                   check (audience in ('everyone', 'trial', 'paying',
                                       'cancelled', 'by_plan', 'specific')),
  audience_plans   text[] not null default '{}',
  audience_team_ids uuid[] not null default '{}',
  status         text not null default 'draft'
                   check (status in ('draft', 'published', 'archived')),
  /* Denormalised counters — kept current by the dismissal/view writers so the
     §27 table doesn't need two aggregate subqueries per row. */
  view_count      integer not null default 0,
  dismiss_count   integer not null default 0,
  created_by     uuid references auth.users(id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create index if not exists announcements_active_idx
  on public.announcements (status, starts_at, ends_at);

drop trigger if exists on_announcements_update on public.announcements;
create trigger on_announcements_update
  before update on public.announcements
  for each row execute function public.touch_updated_at();

create table if not exists public.announcement_dismissals (
  announcement_id uuid not null references public.announcements(id) on delete cascade,
  user_id         uuid not null references auth.users(id) on delete cascade,
  dismissed       boolean not null default true,
  dismissed_at    timestamptz not null default now(),
  primary key (announcement_id, user_id)
);

-- §27 "Views" — one row the first time a user is shown the banner. Separate
-- from dismissals because a user can see a banner many times without ever
-- dismissing it, and an undismissable banner has no dismissal row at all.
create table if not exists public.announcement_views (
  announcement_id uuid not null references public.announcements(id) on delete cascade,
  user_id         uuid not null references auth.users(id) on delete cascade,
  first_seen_at   timestamptz not null default now(),
  primary key (announcement_id, user_id)
);

/*
 * §27 "Views" / "Dismissed" counters.
 *
 * A read-modify-write from the app would lose increments under concurrency —
 * two users dismissing the same banner in the same instant would both read N
 * and both write N+1. Doing it as one atomic UPDATE in the database is both
 * correct and a single round trip.
 *
 * `p_column` is validated against a fixed list rather than interpolated: this
 * function is reachable from a customer-triggered dismissal, so an unchecked
 * identifier would be an injection point into a privileged UPDATE.
 */
create or replace function public.increment_announcement_counter(
  p_id uuid,
  p_column text
)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  if p_column = 'view_count' then
    update public.announcements set view_count = view_count + 1 where id = p_id;
  elsif p_column = 'dismiss_count' then
    update public.announcements set dismiss_count = dismiss_count + 1 where id = p_id;
  else
    raise exception 'increment_announcement_counter: unknown column %', p_column;
  end if;
end;
$$;

-- Only the server calls this, through the service-role client.
revoke execute on function public.increment_announcement_counter(uuid, text)
  from public, anon, authenticated;

/* ========================================================================== */
/* STEP 9 — Analytics events (§39–§42)                                        */
/* ========================================================================== */

create table if not exists public.analytics_events (
  id           uuid primary key default gen_random_uuid(),
  event_type   text not null,
  user_id      uuid references auth.users(id) on delete set null,
  team_id      uuid references public.teams(id) on delete set null,
  /* §18 feature-usage rollups group by this rather than by event_type, so a
     feature can add events without the usage table needing to learn them. */
  feature      text not null default '',
  object_type  text not null default '',
  object_id    text not null default '',
  source       text not null default '',
  plan         text not null default '',
  /* §39 — "meaningful activity" is a real product action, not a login.
     Stamped at write time so activity queries stay a single indexed scan. */
  meaningful   boolean not null default false,
  metadata     jsonb not null default '{}'::jsonb,
  created_at   timestamptz not null default now()
);

-- Drives §10 active workspaces, §16 DAU/WAU/MAU and §32 health rules.
create index if not exists analytics_events_meaningful_idx
  on public.analytics_events (created_at desc)
  where meaningful = true;
create index if not exists analytics_events_team_time_idx
  on public.analytics_events (team_id, created_at desc);
create index if not exists analytics_events_user_time_idx
  on public.analytics_events (user_id, created_at desc);
create index if not exists analytics_events_type_time_idx
  on public.analytics_events (event_type, created_at desc);
create index if not exists analytics_events_feature_time_idx
  on public.analytics_events (feature, created_at desc)
  where feature <> '';

-- Last meaningful activity per workspace. §20 "Last Activity", §32 health and
-- §10 active-workspace counts all reduce to a lookup here instead of a
-- max(created_at) group-by over the whole event table.
create table if not exists public.team_activity_summary (
  team_id            uuid primary key references public.teams(id) on delete cascade,
  last_activity_at   timestamptz,
  last_event_type    text not null default '',
  activated_at       timestamptz,
  updated_at         timestamptz not null default now()
);

/*
 * Maintain the summary from the event stream. `activated_at` is the first
 * meaningful action a workspace ever performed — §32 "Never Activated" is
 * exactly "this is still null".
 */
create or replace function public.roll_up_team_activity()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if new.meaningful = false or new.team_id is null then
    return new;
  end if;
  insert into public.team_activity_summary
    (team_id, last_activity_at, last_event_type, activated_at, updated_at)
  values
    (new.team_id, new.created_at, new.event_type, new.created_at, now())
  on conflict (team_id) do update set
    last_activity_at = greatest(
      public.team_activity_summary.last_activity_at, excluded.last_activity_at),
    last_event_type  = excluded.last_event_type,
    activated_at     = least(
      coalesce(public.team_activity_summary.activated_at, excluded.activated_at),
      excluded.activated_at),
    updated_at       = now();
  return new;
end;
$$;

drop trigger if exists on_analytics_event_rollup on public.analytics_events;
create trigger on_analytics_event_rollup
  after insert on public.analytics_events
  for each row execute function public.roll_up_team_activity();

/* ========================================================================== */
/* STEP 10 — RLS.                                                             */
/*                                                                            */
/* Every table above is written and read exclusively by server-side code       */
/* holding the service-role key, which bypasses RLS. Enabling RLS with NO      */
/* policies is therefore the correct configuration: the anon/authenticated     */
/* roles a browser can reach see nothing at all. A missing `enable row level   */
/* security` here would expose the whole customer list through PostgREST.      */
/* ========================================================================== */

alter table public.super_admins                enable row level security;
alter table public.super_admin_otp_codes       enable row level security;
alter table public.super_admin_sessions        enable row level security;
alter table public.super_admin_login_attempts  enable row level security;
alter table public.super_admin_audit_log       enable row level security;
alter table public.super_admin_impersonations  enable row level security;
alter table public.announcements               enable row level security;
alter table public.announcement_dismissals     enable row level security;
alter table public.announcement_views          enable row level security;
alter table public.analytics_events            enable row level security;
alter table public.team_activity_summary       enable row level security;

/* ========================================================================== */
/* STEP 11 — Reporting aggregates.                                            */
/*                                                                            */
/* PostgREST cannot express GROUP BY, and the console needs per-workspace and  */
/* per-feature rollups over tables with a row per CRM record. Pulling those    */
/* rows into Node to count them would move the whole database over the wire    */
/* on every dashboard load, so the aggregation stays in SQL.                   */
/*                                                                            */
/* SECURITY: Postgres grants EXECUTE on new functions to PUBLIC by default,    */
/* and PostgREST exposes every executable function as an RPC endpoint. These   */
/* read across ALL tenants, so the grants are revoked immediately below —      */
/* without that, any signed-in customer could POST /rpc/... and read Label's   */
/* entire revenue and customer base.                                          */
/* ========================================================================== */

-- §20 (Contacts Count), §25 (Usage tab), §32 (Never Activated).
create or replace function public.super_admin_workspace_stats()
returns table (
  team_id              uuid,
  users_count          bigint,
  contacts_count       bigint,
  tasks_count          bigint,
  pipeline_items_count bigint,
  documents_count      bigint,
  whatsapp_messages    bigint,
  ai_requests          bigint
)
language sql stable security definer
set search_path = public
as $$
  select
    t.id,
    (select count(*) from public.team_memberships m where m.team_id = t.id),
    (select count(*) from public.contacts c where c.team_id = t.id),
    (select count(*) from public.tasks k where k.team_id = t.id),
    (select count(*) from public.pipeline_items p where p.team_id = t.id),
    (select count(*) from public.documents d where d.team_id = t.id),
    (select count(*) from public.whatsapp_messages w
       where w.team_id = t.id and w.direction = 'out'),
    (select count(*) from public.analytics_events e
       where e.team_id = t.id and e.event_type = 'ai_used')
  from public.teams t
$$;

-- §18 Feature Usage Table.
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
   group by e.feature
$$;

-- §13 funnel stage counts + §19 AI totals — one grouped scan instead of one
-- count query per event type.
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
   group by e.event_type
$$;

-- §10 Active Workspaces, §16 Active Users / DAU / WAU / MAU.
--
-- §16 says to include DAU/WAU/MAU only "if technically easy to calculate from
-- existing activity data". With `analytics_events.meaningful` it is one indexed
-- count-distinct per window, so it ships.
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
$$;

-- §19 optional "Top AI action types".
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
   group by 1
   order by 2 desc
   limit 10
$$;

do $$
declare fn text;
begin
  foreach fn in array array[
    'super_admin_workspace_stats()',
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

-- `impersonated_team_ids` is called from inside RLS policies, so it must stay
-- executable by `authenticated` — but it is scoped to auth.uid() and re-checks
-- the whitelist, so a customer calling it directly gets an empty set.

/* ========================================================================== */
/* STEP 12 — The one customer-facing policy on this feature's tables.          */
/* ========================================================================== */

-- Dismissals are written server-side today (the counter has to be bumped
-- atomically alongside them), so these policies are not on the critical path.
-- They exist so the ✕ can move to a direct client write later without a schema
-- change, and they are scoped to the caller's own user id: a customer may see
-- and set their own dismissal state and nothing else.
drop policy if exists "own_upsert_announcement_dismissals" on public.announcement_dismissals;
create policy "own_upsert_announcement_dismissals" on public.announcement_dismissals
  for insert to authenticated with check (auth.uid() = user_id);

drop policy if exists "own_select_announcement_dismissals" on public.announcement_dismissals;
create policy "own_select_announcement_dismissals" on public.announcement_dismissals
  for select to authenticated using (auth.uid() = user_id);
