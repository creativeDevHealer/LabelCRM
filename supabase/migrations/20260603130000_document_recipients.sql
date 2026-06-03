-- ============================================================================
-- Multi-recipient documents — switches the documents schema from a single
-- recipient (id+name+email+phone columns) to an unbounded list stored in a
-- new `recipients` jsonb column.
--
-- Each entry: { contactId, name, email, phone, company }.
-- The legacy single-recipient columns are kept (NOT dropped) so old code can
-- still read them; new code reads/writes `recipients`. A backfill copies the
-- existing recipient (when one exists) into the new array.
-- ============================================================================

alter table public.documents
  add column if not exists recipients jsonb not null default '[]'::jsonb;

-- Backfill: any document that had a single recipient gets a one-element array
-- with the same snapshot. Skip rows where recipients is already non-empty
-- (re-running this migration must be idempotent).
update public.documents
   set recipients = jsonb_build_array(
         jsonb_build_object(
           'contactId', recipient_contact_id,
           'name',      recipient_name,
           'email',     recipient_email,
           'phone',     recipient_phone,
           'company',   ''
         )
       )
 where jsonb_array_length(recipients) = 0
   and (
        recipient_contact_id is not null
        or coalesce(recipient_name, '')  <> ''
        or coalesce(recipient_email, '') <> ''
        or coalesce(recipient_phone, '') <> ''
   );
