-- ============================================================================
-- pipeline_items.assignee → linked contact
-- Adds an assignee_id FK to contacts so the "מטפל" field on an opportunity is
-- a real link, not free text. The existing `assignee` text column is kept as a
-- denormalised display-name cache (mirrors how contact_id + contact_name work
-- side-by-side already). When the chosen contact's name is renamed elsewhere,
-- callers refresh `assignee` from the join client-side; this column survives
-- contact deletion via on-delete-set-null.
-- ============================================================================

alter table public.pipeline_items
  add column if not exists assignee_id uuid
    references public.contacts(id) on delete set null;

create index if not exists pipeline_items_assignee_id_idx
  on public.pipeline_items (assignee_id);
