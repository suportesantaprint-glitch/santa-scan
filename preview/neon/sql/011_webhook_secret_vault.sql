BEGIN;
CREATE TABLE santa_preview.webhook_secret_generations (
 id uuid PRIMARY KEY,
 owner_id text NOT NULL,
 destination_id uuid NOT NULL,
 generation integer NOT NULL CHECK(generation BETWEEN 1 AND 20),
 envelope_version integer NOT NULL DEFAULT 1 CHECK(envelope_version=1),
 key_id text NOT NULL CHECK(key_id ~ '^[A-Za-z0-9_-]{1,40}$'),
 nonce text NOT NULL CHECK(nonce ~ '^[A-Za-z0-9_-]{16}$'),
 ciphertext text NOT NULL CHECK(ciphertext ~ '^[A-Za-z0-9_-]{43}$'),
 auth_tag text NOT NULL CHECK(auth_tag ~ '^[A-Za-z0-9_-]{22}$'),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(owner_id,destination_id,generation),
 UNIQUE(key_id,nonce),
 FOREIGN KEY(owner_id,destination_id) REFERENCES santa_preview.webhook_destinations(owner_id,id)
);
-- The portal role must not read or write the vault; future issuance/worker roles
-- require an independent security review and explicit least-privilege grants.
REVOKE ALL ON santa_preview.webhook_secret_generations FROM PUBLIC;
DO $$
BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='santa_preview_runtime') THEN
  REVOKE ALL ON santa_preview.webhook_secret_generations FROM santa_preview_runtime;
 END IF;
END $$;
COMMIT;
