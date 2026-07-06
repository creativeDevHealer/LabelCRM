-- ============================================================================
-- Add `meet_link` to calendar_events so a real Google Meet conference URL can
-- be persisted per event.
--
-- The link is created by Google Calendar itself: when an event is inserted /
-- patched with `conferenceData.createRequest` and `conferenceDataVersion=1`,
-- Google provisions a Meet room and returns its `hangoutLink`. We store that
-- value here so the CRM can render a working "join" button and copy the URL.
--
-- Nullable + no default: local events without a Meet room simply leave it
-- NULL, so nothing existing changes.
-- ============================================================================

alter table public.calendar_events
  add column if not exists meet_link text;
