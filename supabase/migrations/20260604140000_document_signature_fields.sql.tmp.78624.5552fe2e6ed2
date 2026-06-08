-- ============================================================================
-- Multi-signature support for documents.
--
-- Each document now carries an array of signature fields instead of a single
-- /signature_box/ rectangle. A field is a per-page coordinate rectangle plus
-- the captured signature data and timestamp once the recipient fills it in.
--
-- Shape (jsonb element):
--   {
--     "id":        "sig-1",            -- stable identifier the signer submits against
--     "page":      1,                  -- 1-indexed PDF page
--     "x": 0.33, "y": 0.78,            -- top-left as fraction of page width/height
--     "w": 0.34, "h": 0.08,            -- width/height as fractions
--     "signedData": null | "data:...", -- PNG data URL once signed
--     "signedAt":   null | "ISO"
--   }
--
-- Backward compat: existing rows keep their /signature_box/ and
-- /signature_data/ columns. The application reads /signature_fields/ first
-- and synthesises a single-element array from the legacy columns when the
-- array is empty, so older docs continue to render and sign correctly.
-- Once a legacy doc is re-saved, the application populates the array.
-- ============================================================================

alter table public.documents
  add column if not exists signature_fields jsonb not null default '[]'::jsonb;
