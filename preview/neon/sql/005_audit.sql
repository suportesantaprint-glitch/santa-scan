BEGIN;
-- Invoker view inherits the caller's access; the API must always filter owner_id.
CREATE VIEW santa_preview.audit_history WITH (security_invoker=true) AS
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
 FROM santa_preview.document_acceptances a JOIN santa_preview.documents d ON d.owner_id=a.owner_id AND d.id=a.document_id AND d.sha256=a.document_sha256;
REVOKE ALL ON santa_preview.audit_history FROM PUBLIC;
CREATE INDEX preview_process_events_owner_created ON santa_preview.process_events(owner_id,created_at DESC);
CREATE INDEX preview_acceptances_owner_created ON santa_preview.document_acceptances(owner_id,created_at DESC);
COMMIT;
