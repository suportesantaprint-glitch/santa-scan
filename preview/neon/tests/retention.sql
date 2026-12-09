BEGIN;
DO $$
DECLARE f uuid; d uuid; other uuid; sha text; payload bytea:=decode('255044462d','hex');
BEGIN
 sha:=encode(sha256(payload),'hex');
 INSERT INTO santa_preview.folders(owner_id,name) VALUES('retention-a','Fixture A') RETURNING id INTO f;
 INSERT INTO santa_preview.folders(owner_id,name) VALUES('retention-b','Fixture B') RETURNING id INTO other;
 INSERT INTO santa_preview.documents(owner_id,folder_id,title,file_name,mime_type,sha256,content) VALUES('retention-a',f,'Fixture','a.pdf','application/pdf',sha,payload) RETURNING id INTO d;
 IF santa_preview.classify_retention('retention-b',d,0,'Contrato','dated',DATE '2027-01-01','Fixture') THEN RAISE EXCEPTION 'cross-owner classification'; END IF;
 IF santa_preview.classify_retention('retention-a',d,1,'Contrato','dated',DATE '2027-01-01','Fixture') THEN RAISE EXCEPTION 'wrong initial revision'; END IF;
 IF santa_preview.classify_retention('retention-a',d,0,'Contrato','hold',DATE '2027-01-01','Fixture') THEN RAISE EXCEPTION 'hold with date accepted'; END IF;
 IF santa_preview.classify_retention('retention-a',d,0,'Contrato','dated',NULL,'Fixture') THEN RAISE EXCEPTION 'missing date accepted'; END IF;
 IF santa_preview.classify_retention('retention-a',d,0,'Contrato','dated',DATE '2027-01-01',' ') THEN RAISE EXCEPTION 'missing reason'; END IF;
 IF NOT santa_preview.classify_retention('retention-a',d,0,'Contrato','dated',DATE '2027-01-01','Fixture') THEN RAISE EXCEPTION 'initial classification failed'; END IF;
 IF santa_preview.classify_retention('retention-a',d,0,'Contrato','hold',NULL,'Fixture') THEN RAISE EXCEPTION 'stale revision accepted'; END IF;
 IF NOT santa_preview.classify_retention('retention-a',d,1,'Contrato','hold',NULL,'Fixture preservation') THEN RAISE EXCEPTION 'hold failed'; END IF;
 IF NOT santa_preview.classify_retention('retention-a',d,2,'Contrato','permanent',NULL,'Fixture retention') THEN RAISE EXCEPTION 'review failed'; END IF;
 IF (SELECT count(*) FROM santa_preview.retention_events WHERE owner_id='retention-a' AND document_id=d)<>3 THEN RAISE EXCEPTION 'invalid history'; END IF;
 IF (SELECT count(*) FROM santa_preview.audit_history WHERE owner_id='retention-a' AND document_id=d AND kind='retention_classified')<>3 THEN RAISE EXCEPTION 'audit missing'; END IF;
 IF NOT EXISTS(SELECT 1 FROM santa_preview.documents WHERE owner_id='retention-a' AND id=d AND content=payload) THEN RAISE EXCEPTION 'document modified'; END IF;
END $$;
ROLLBACK;
