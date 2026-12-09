BEGIN;
CREATE TABLE santa_preview.retention_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 owner_id text NOT NULL CHECK (length(owner_id) BETWEEN 1 AND 256),
 document_id uuid NOT NULL,
 revision integer NOT NULL CHECK (revision BETWEEN 1 AND 100),
 category text NOT NULL CHECK (length(btrim(category)) BETWEEN 1 AND 80),
 mode text NOT NULL CHECK (mode IN ('dated','permanent','hold')),
 retain_until date,
 reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 500),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(owner_id,document_id,revision),
 FOREIGN KEY(owner_id,document_id) REFERENCES santa_preview.documents(owner_id,id),
 CHECK ((mode='dated' AND retain_until IS NOT NULL AND retain_until BETWEEN DATE '2000-01-01' AND DATE '2099-12-31') OR (mode IN ('permanent','hold') AND retain_until IS NULL))
);
CREATE INDEX preview_retention_owner_created ON santa_preview.retention_events(owner_id,created_at DESC);
-- Compare expected revision and append. Concurrent writes to the same revision cannot both succeed.
CREATE FUNCTION santa_preview.classify_retention(actor text,target uuid,expected_revision integer,classification text,retention_mode text,deadline date,rationale text)
RETURNS boolean LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,santa_preview AS $$
 WITH candidate AS (
  SELECT d.owner_id,d.id FROM santa_preview.documents d
  WHERE d.owner_id=actor AND d.id=target AND expected_revision BETWEEN 0 AND 99
   AND expected_revision=COALESCE((SELECT max(e.revision) FROM santa_preview.retention_events e WHERE e.owner_id=d.owner_id AND e.document_id=d.id),0)
   AND length(btrim(classification)) BETWEEN 1 AND 80 AND length(btrim(rationale)) BETWEEN 1 AND 500
   AND ((retention_mode='dated' AND deadline IS NOT NULL AND deadline BETWEEN DATE '2000-01-01' AND DATE '2099-12-31') OR (retention_mode IN ('permanent','hold') AND deadline IS NULL))
 ), added AS (
  INSERT INTO santa_preview.retention_events(owner_id,document_id,revision,category,mode,retain_until,reason)
  SELECT owner_id,id,expected_revision+1,btrim(classification),retention_mode,deadline,btrim(rationale) FROM candidate
  ON CONFLICT(owner_id,document_id,revision) DO NOTHING RETURNING 1
 )
 SELECT EXISTS(SELECT 1 FROM added);
$$;
REVOKE ALL ON FUNCTION santa_preview.classify_retention(text,uuid,integer,text,text,date,text) FROM PUBLIC;
REVOKE ALL ON santa_preview.retention_events FROM PUBLIC;
CREATE OR REPLACE VIEW santa_preview.audit_history WITH (security_invoker=true) AS
 SELECT f.owner_id,'folder:'||f.id AS event_id,'folder_created'::text AS kind,
 f.id AS entity_id,NULL::uuid AS document_id,f.name AS title,f.created_at
 FROM santa_preview.folders f
 UNION ALL
 SELECT d.owner_id,'document:'||d.id,'document_created',d.id,d.id,d.title,d.created_at
 FROM santa_preview.documents d
 UNION ALL
 SELECT p.owner_id,'process:'||p.id,'process_created',p.id,p.document_id,p.title,p.created_at
 FROM santa_preview.processes p
 UNION ALL
 SELECT e.owner_id,'decision:'||e.process_id||':'||e.step_no,
 CASE e.decision WHEN 'approve' THEN 'step_approved' WHEN 'reject' THEN 'step_rejected' ELSE 'process_cancelled' END,
 p.id,p.document_id,p.title,e.created_at
 FROM santa_preview.process_events e JOIN santa_preview.processes p ON p.owner_id=e.owner_id AND p.id=e.process_id
 UNION ALL
 SELECT a.owner_id,'acceptance:'||a.id,'document_accepted',a.id,a.document_id,d.title,a.created_at
 FROM santa_preview.document_acceptances a JOIN santa_preview.documents d ON d.owner_id=a.owner_id AND d.id=a.document_id AND d.sha256=a.document_sha256
 UNION ALL
 SELECT r.owner_id,'retention:'||r.id,'retention_classified',r.id,r.document_id,d.title,r.created_at
 FROM santa_preview.retention_events r JOIN santa_preview.documents d ON d.owner_id=r.owner_id AND d.id=r.document_id;
COMMIT;
