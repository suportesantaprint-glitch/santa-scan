BEGIN;
CREATE TABLE santa_preview.integration_keys (
 id uuid PRIMARY KEY,
 owner_id text NOT NULL CHECK(length(owner_id) BETWEEN 1 AND 256),
 slot integer NOT NULL CHECK(slot BETWEEN 1 AND 20),
 label text NOT NULL CHECK(length(btrim(label)) BETWEEN 1 AND 80),
 secret_hash text NOT NULL CHECK(secret_hash ~ '^[a-f0-9]{64}$'),
 scope text NOT NULL CHECK(scope IN ('documents:read','processes:read')),
 created_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL,
 UNIQUE(owner_id,id), UNIQUE(owner_id,slot),
 CHECK(expires_at>created_at AND expires_at<=created_at+interval '30 days')
);
CREATE TABLE santa_preview.integration_revocations (
 owner_id text NOT NULL,
 key_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(owner_id,key_id),
 FOREIGN KEY(owner_id,key_id) REFERENCES santa_preview.integration_keys(owner_id,id)
);
CREATE FUNCTION santa_preview.integration_owner(key_identifier uuid,digest text,requested_scope text)
RETURNS text LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,santa_preview AS $$
 SELECT k.owner_id FROM santa_preview.integration_keys k
 WHERE k.id=key_identifier AND k.secret_hash=digest AND k.scope=requested_scope
 AND k.expires_at>now()
 AND NOT EXISTS(SELECT 1 FROM santa_preview.integration_revocations r WHERE r.owner_id=k.owner_id AND r.key_id=k.id)
$$;
REVOKE ALL ON santa_preview.integration_keys,santa_preview.integration_revocations FROM PUBLIC;
REVOKE ALL ON FUNCTION santa_preview.integration_owner(uuid,text,text) FROM PUBLIC;
COMMIT;
