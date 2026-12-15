CREATE TABLE IF NOT EXISTS santa_companies (
  id text PRIMARY KEY, cnpj text NOT NULL UNIQUE, name text NOT NULL,
  owner_id text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS santa_users (
  id text PRIMARY KEY, company_id text NOT NULL REFERENCES santa_companies(id),
  username text NOT NULL, display_name text NOT NULL, password_hash text NOT NULL,
  role text NOT NULL CHECK (role IN ('admin','gestor','operador','auditor')),
  department text NOT NULL, active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(company_id, username)
);
CREATE TABLE IF NOT EXISTS santa_sessions (
  token_hash text PRIMARY KEY, user_id text NOT NULL REFERENCES santa_users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS santa_sessions_expiry ON santa_sessions(expires_at);
CREATE TABLE IF NOT EXISTS santa_panel_sessions (
  token_hash text PRIMARY KEY REFERENCES santa_sessions(token_hash) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS santa_panel_uploads (
  token_hash text PRIMARY KEY,
  session_hash text REFERENCES santa_sessions(token_hash) ON DELETE SET NULL,
  workspace_id text NOT NULL REFERENCES santa_companies(id),
  user_id text NOT NULL REFERENCES santa_users(id),
  doc_id text NOT NULL, folder_id text NOT NULL, doc_type_id text NOT NULL,
  title text NOT NULL, metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'waiting' CHECK(status IN ('waiting','complete')),
  result jsonb, expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS santa_panel_uploads_expiry ON santa_panel_uploads(expires_at);
CREATE TABLE IF NOT EXISTS santa_login_limits (
  key text PRIMARY KEY, attempts integer NOT NULL DEFAULT 0, expires_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS santa_records (
  path text PRIMARY KEY, workspace_id text NOT NULL REFERENCES santa_companies(id),
  collection_path text NOT NULL, record_id text NOT NULL, kind text NOT NULL,
  data jsonb NOT NULL CHECK(jsonb_typeof(data) = 'object'),
  updated_at timestamptz NOT NULL DEFAULT now(),
  search_text tsvector GENERATED ALWAYS AS (
    to_tsvector('portuguese'::regconfig,
      coalesce(data->>'title','') || ' ' || coalesce(data->>'code','') || ' ' ||
      coalesce(data->>'fileName','') || ' ' || coalesce(data->>'ocrText','') || ' ' ||
      coalesce(data->>'tags','') || ' ' || coalesce(data->>'metadata',''))
  ) STORED,
  CHECK(path LIKE 'workspaces/' || workspace_id || '/%')
);
CREATE INDEX IF NOT EXISTS santa_records_collection ON santa_records(workspace_id, collection_path, updated_at DESC);
CREATE INDEX IF NOT EXISTS santa_records_search ON santa_records USING gin(search_text);
CREATE TABLE IF NOT EXISTS santa_files (
  path text PRIMARY KEY, workspace_id text NOT NULL REFERENCES santa_companies(id),
  doc_id text NOT NULL, version integer NOT NULL CHECK(version BETWEEN 1 AND 999),
  owner_id text NOT NULL REFERENCES santa_users(id), file_name text NOT NULL, mime_type text NOT NULL,
  file_size bigint NOT NULL, sha256 text NOT NULL, disk_name text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS santa_uploads (
  token_hash text PRIMARY KEY, path text NOT NULL UNIQUE, workspace_id text NOT NULL REFERENCES santa_companies(id),
  doc_id text NOT NULL, version integer NOT NULL, owner_id text NOT NULL REFERENCES santa_users(id),
  file_name text NOT NULL, mime_type text NOT NULL, file_size bigint NOT NULL,
  expires_at timestamptz NOT NULL, used boolean NOT NULL DEFAULT false
);
-- Legacy tickets lacked session binding and must never be accepted after migration.
ALTER TABLE santa_uploads ADD COLUMN IF NOT EXISTS session_hash text REFERENCES santa_sessions(token_hash) ON DELETE CASCADE;
ALTER TABLE santa_uploads ADD COLUMN IF NOT EXISTS folder_id text;
DELETE FROM santa_uploads WHERE session_hash IS NULL;
CREATE INDEX IF NOT EXISTS santa_uploads_session ON santa_uploads(session_hash);
CREATE TABLE IF NOT EXISTS santa_file_deletions (disk_name text PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS santa_devices (
  id text PRIMARY KEY, workspace_id text NOT NULL REFERENCES santa_companies(id), name text NOT NULL,
  vendor text NOT NULL, model text NOT NULL, secret_hash text NOT NULL, status text NOT NULL DEFAULT 'active',
  created_by text NOT NULL REFERENCES santa_users(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS santa_capture_sessions (
  id text PRIMARY KEY, workspace_id text NOT NULL REFERENCES santa_companies(id), user_id text NOT NULL REFERENCES santa_users(id),
  secret_hash text NOT NULL, device_id text REFERENCES santa_devices(id), expires_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'waiting', pdf bytea CHECK(octet_length(pdf)<=3145728)
);
CREATE TABLE IF NOT EXISTS santa_reading_receipts (
  workspace_id text NOT NULL REFERENCES santa_companies(id), doc_id text NOT NULL, user_id text NOT NULL REFERENCES santa_users(id),
  name text NOT NULL, version integer NOT NULL, sha256 text NOT NULL, acknowledged_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,doc_id,user_id,version,sha256)
);
CREATE OR REPLACE FUNCTION santa_immutable_receipt() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Reading receipts are immutable'; END;
$$;
DROP TRIGGER IF EXISTS santa_immutable_receipt_trigger ON santa_reading_receipts;
CREATE TRIGGER santa_immutable_receipt_trigger BEFORE UPDATE OR DELETE ON santa_reading_receipts FOR EACH ROW EXECUTE FUNCTION santa_immutable_receipt();
CREATE OR REPLACE FUNCTION santa_preserve_audit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.kind = 'auditLogs' THEN RAISE EXCEPTION 'Audit records are immutable'; END IF;
  IF TG_OP = 'UPDATE' THEN RETURN NEW; END IF;
  RETURN OLD;
END;
$$;
DROP TRIGGER IF EXISTS santa_immutable_audit ON santa_records;
CREATE TRIGGER santa_immutable_audit BEFORE UPDATE OR DELETE ON santa_records FOR EACH ROW EXECUTE FUNCTION santa_preserve_audit();
