BEGIN;
DO $$
DECLARE f uuid; d uuid; other_f uuid; corrupt uuid; bytes bytea:=decode('255044462d','hex'); digest text;
BEGIN
 digest:=encode(sha256(bytes),'hex');
 INSERT INTO santa_preview.folders(owner_id,name) VALUES('acceptance-a','Fixture') RETURNING id INTO f;
 INSERT INTO santa_preview.folders(owner_id,name) VALUES('acceptance-b','Fixture B') RETURNING id INTO other_f;
 INSERT INTO santa_preview.documents(owner_id,folder_id,title,file_name,mime_type,sha256,content) VALUES('acceptance-a',f,'Fixture','a.pdf','application/pdf',digest,bytes) RETURNING id INTO d;
 INSERT INTO santa_preview.documents(owner_id,folder_id,title,file_name,mime_type,sha256,content) VALUES('acceptance-b',other_f,'Corrupt fixture','b.pdf','application/pdf',repeat('b',64),bytes) RETURNING id INTO corrupt;
 IF santa_preview.accept_document('acceptance-b',d,digest,1) THEN RAISE EXCEPTION 'cross-owner acceptance'; END IF;
 IF santa_preview.accept_document('acceptance-a',d,repeat('c',64),1) THEN RAISE EXCEPTION 'wrong digest accepted'; END IF;
 IF santa_preview.accept_document('acceptance-a',d,digest,2) THEN RAISE EXCEPTION 'unsupported declaration'; END IF;
 IF santa_preview.accept_document('acceptance-b',corrupt,repeat('b',64),1) THEN RAISE EXCEPTION 'corrupt bytes accepted'; END IF;
 IF NOT santa_preview.accept_document('acceptance-a',d,digest,1) THEN RAISE EXCEPTION 'valid acceptance rejected'; END IF;
 IF santa_preview.accept_document('acceptance-a',d,digest,1) THEN RAISE EXCEPTION 'duplicate acceptance'; END IF;
 IF (SELECT count(*) FROM santa_preview.document_acceptances WHERE owner_id='acceptance-a' AND document_id=d AND document_sha256=digest)<>1 THEN RAISE EXCEPTION 'invalid receipt count'; END IF;
END $$;
ROLLBACK;
