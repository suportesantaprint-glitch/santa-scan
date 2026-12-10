BEGIN;
CREATE TABLE santa_preview.webhook_destinations (
 id uuid PRIMARY KEY,
 owner_id text NOT NULL CHECK(length(owner_id) BETWEEN 1 AND 256),
 slot integer NOT NULL CHECK(slot BETWEEN 1 AND 10),
 label text NOT NULL CHECK(length(btrim(label)) BETWEEN 1 AND 80),
 endpoint_url text NOT NULL CHECK(length(endpoint_url) BETWEEN 12 AND 1024 AND left(endpoint_url,8)='https://'),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(owner_id,id), UNIQUE(owner_id,slot), UNIQUE(owner_id,endpoint_url)
);
CREATE TABLE santa_preview.webhook_revocations (
 owner_id text NOT NULL,
 destination_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(owner_id,destination_id),
 FOREIGN KEY(owner_id,destination_id) REFERENCES santa_preview.webhook_destinations(owner_id,id)
);
-- No active state, secret, network delivery or mutation of destination identity.
REVOKE ALL ON santa_preview.webhook_destinations,santa_preview.webhook_revocations FROM PUBLIC;
-- Existing default privileges may grant UPDATE/DELETE to the runtime.
-- CI may not provision the runtime role; the deployed preview does.
DO $$
BEGIN
 IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='santa_preview_runtime') THEN
  REVOKE UPDATE, DELETE, TRUNCATE ON santa_preview.webhook_destinations,santa_preview.webhook_revocations FROM santa_preview_runtime;
  GRANT SELECT, INSERT ON santa_preview.webhook_destinations,santa_preview.webhook_revocations TO santa_preview_runtime;
 END IF;
END $$;
COMMIT;
