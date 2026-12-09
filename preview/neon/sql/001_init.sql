BEGIN;
CREATE SCHEMA IF NOT EXISTS santa_preview;
CREATE TABLE IF NOT EXISTS santa_preview.folders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id text NOT NULL CHECK (length(owner_id) BETWEEN 1 AND 256),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(owner_id,id)
);
CREATE TABLE IF NOT EXISTS santa_preview.documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id text NOT NULL CHECK (length(owner_id) BETWEEN 1 AND 256),
  folder_id uuid NOT NULL,
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 200),
  file_name text NOT NULL CHECK (length(file_name) BETWEEN 1 AND 180),
  mime_type text NOT NULL CHECK (mime_type IN ('application/pdf','image/png','image/jpeg')),
  sha256 text NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  content bytea NOT NULL CHECK (octet_length(content) BETWEEN 1 AND 1048576),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(owner_id,folder_id) REFERENCES santa_preview.folders(owner_id,id)
);
CREATE INDEX IF NOT EXISTS preview_folders_owner_created ON santa_preview.folders(owner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS preview_documents_owner_created ON santa_preview.documents(owner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS preview_documents_folder ON santa_preview.documents(owner_id, folder_id);
COMMIT;
