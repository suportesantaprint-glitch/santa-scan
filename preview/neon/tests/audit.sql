BEGIN;
DO $$
DECLARE f uuid; d uuid; p uuid; b uuid; sha text; payload bytea:=decode('255044462d','hex');
BEGIN
 sha:=encode(sha256(payload),'hex');
 INSERT INTO santa_preview.folders(owner_id,name) VALUES('audit-a','Fixture A') RETURNING id INTO f;
 INSERT INTO santa_preview.folders(owner_id,name) VALUES('audit-b','Fixture B') RETURNING id INTO b;
 INSERT INTO santa_preview.documents(owner_id,folder_id,title,file_name,mime_type,sha256,content) VALUES('audit-a',f,'Audit file','test.pdf','application/pdf',sha,payload) RETURNING id INTO d;
 INSERT INTO santa_preview.processes(owner_id,document_id,title,steps) VALUES('audit-a',d,'Audit process',ARRAY['Review']) RETURNING id INTO p;
 IF NOT santa_preview.decide_process('audit-a',p,1,'approve','') THEN RAISE EXCEPTION 'decision failed'; END IF;
 IF NOT santa_preview.accept_document('audit-a',d,sha,1) THEN RAISE EXCEPTION 'acceptance failed'; END IF;
 IF (SELECT count(*) FROM santa_preview.audit_history WHERE owner_id='audit-a')<>5 THEN RAISE EXCEPTION 'missing events'; END IF;
 IF (SELECT count(*) FROM santa_preview.audit_history WHERE owner_id='audit-b')<>1 THEN RAISE EXCEPTION 'incorrect tenant filter'; END IF;
 IF (SELECT count(DISTINCT event_id) FROM santa_preview.audit_history WHERE owner_id='audit-a')<>5 THEN RAISE EXCEPTION 'duplicate event IDs'; END IF;
 IF (SELECT count(*) FROM santa_preview.audit_history WHERE owner_id='audit-a' AND kind='document_accepted' AND document_id=d)<>1 THEN RAISE EXCEPTION 'invalid acceptance projection'; END IF;
 IF EXISTS(SELECT 1 FROM santa_preview.audit_history WHERE owner_id='audit-b' AND document_id=d) THEN RAISE EXCEPTION 'cross-owner projection'; END IF;
END $$;
ROLLBACK;
