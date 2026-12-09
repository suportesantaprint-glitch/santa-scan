BEGIN;
CREATE UNIQUE INDEX preview_documents_owner_id_sha ON santa_preview.documents(owner_id,id,sha256);
CREATE TABLE santa_preview.document_acceptances (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 owner_id text NOT NULL CHECK (length(owner_id) BETWEEN 1 AND 256),
 document_id uuid NOT NULL,
 document_sha256 text NOT NULL CHECK (document_sha256 ~ '^[a-f0-9]{64}$'),
 declaration_version integer NOT NULL CHECK (declaration_version=1),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(owner_id,document_id,document_sha256,declaration_version),
 FOREIGN KEY(owner_id,document_id,document_sha256) REFERENCES santa_preview.documents(owner_id,id,sha256)
);
CREATE FUNCTION santa_preview.accept_document(actor text,target uuid,expected_sha text,policy integer)
RETURNS boolean LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,santa_preview AS $$
 WITH inserted AS (
  INSERT INTO santa_preview.document_acceptances(owner_id,document_id,document_sha256,declaration_version)
  SELECT d.owner_id,d.id,d.sha256,policy FROM santa_preview.documents d
  WHERE d.owner_id=actor AND d.id=target AND d.sha256=expected_sha AND policy=1
    AND encode(sha256(d.content),'hex')=d.sha256
  ON CONFLICT(owner_id,document_id,document_sha256,declaration_version) DO NOTHING RETURNING 1
 )
 SELECT EXISTS(SELECT 1 FROM inserted);
$$;
REVOKE ALL ON FUNCTION santa_preview.accept_document(text,uuid,text,integer) FROM PUBLIC;
REVOKE ALL ON santa_preview.document_acceptances FROM PUBLIC;
COMMIT;
