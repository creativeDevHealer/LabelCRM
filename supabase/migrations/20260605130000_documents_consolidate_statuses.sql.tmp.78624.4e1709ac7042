-- ============================================================================
-- Consolidate the redundant "sent to client" and "waiting for signature"
-- statuses into a single "waiting for signature" state.
--
-- We previously had four statuses on documents:
--   טיוטה            (draft)
--   נשלח ללקוח       (sent to client)
--   ממתין לחתימה    (waiting for signature)
--   חתום             (signed)
--
-- The middle two are functionally identical — once the sign link is sent
-- the doc is, by definition, waiting for a signature, and we don't track
-- recipient-opens to distinguish them. Collapsing them to "ממתין לחתימה"
-- simplifies the UI status pill, the segment tabs, and the auto-status
-- transitions in updateDocument/setDocumentsStatus.
-- ============================================================================

-- Move existing rows over to the new canonical value first so the CHECK
-- constraint swap below doesn't fail.
update public.documents
   set status = 'ממתין לחתימה'
 where status = 'נשלח ללקוח';

-- The original migration installed the CHECK constraint as part of the
-- column definition. Postgres auto-names it `documents_status_check`.
-- Drop + recreate it with the new allow-list.
alter table public.documents
  drop constraint if exists documents_status_check;

alter table public.documents
  add constraint documents_status_check
    check (status in ('טיוטה', 'ממתין לחתימה', 'חתום'));
