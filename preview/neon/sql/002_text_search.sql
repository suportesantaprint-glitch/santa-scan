BEGIN;
ALTER TABLE santa_preview.documents ADD COLUMN IF NOT EXISTS indexed_text text NOT NULL DEFAULT '' CHECK (char_length(indexed_text) <= 20000);
ALTER TABLE santa_preview.documents ADD COLUMN IF NOT EXISTS search_vector tsvector GENERATED ALWAYS AS (
  to_tsvector('pg_catalog.portuguese'::regconfig, coalesce(title,'') || ' ' || coalesce(file_name,'') || ' ' || coalesce(indexed_text,''))
) STORED;
CREATE INDEX IF NOT EXISTS preview_documents_text_search ON santa_preview.documents USING gin(search_vector);
COMMIT;
