-- ============================================================================
-- team_members.status — expanded to four states per the design.
-- The original constraint only allowed 'active' / 'suspended'; the user-
-- management spec adds two more transitional states:
--   on_hold   — temporarily paused, can be re-activated easily (השהייה)
--   pending   — invited but the team member has not yet completed signup
--               or first login (בהמתנה)
-- Existing rows ('active' / 'suspended') stay valid; the default does not
-- change so seeded members continue defaulting to 'active'.
-- ============================================================================

alter table public.team_members
  drop constraint if exists team_members_status_check;

alter table public.team_members
  add constraint team_members_status_check
  check (status in ('active', 'on_hold', 'pending', 'suspended'));
