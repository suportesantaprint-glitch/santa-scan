BEGIN;
DO $$
DECLARE f uuid; d uuid; p uuid; f2 uuid; d2 uuid; sha text; payload bytea:=decode('255044462d','hex'); k uuid:=gen_random_uuid(); result record;
BEGIN
 sha:=encode(sha256(payload),'hex');
 INSERT INTO santa_preview.folders(owner_id,name) VALUES('event-a','Fixture A') RETURNING id INTO f;
 INSERT INTO santa_preview.folders(owner_id,name) VALUES('event-b','Fixture B') RETURNING id INTO f2;
 INSERT INTO santa_preview.documents(owner_id,folder_id,title,file_name,mime_type,sha256,content) VALUES('event-a',f,'Fixture','a.pdf','application/pdf',sha,payload) RETURNING id INTO d;
 INSERT INTO santa_preview.documents(owner_id,folder_id,title,file_name,mime_type,sha256,content) VALUES('event-b',f2,'Fixture B','b.pdf','application/pdf',sha,payload) RETURNING id INTO d2;
 INSERT INTO santa_preview.processes(owner_id,document_id,title,steps) VALUES('event-a',d,'Fixture',ARRAY['A','B']) RETURNING id INTO p;
 IF NOT santa_preview.decide_process('event-a',p,1,'approve','') THEN RAISE EXCEPTION 'first step failed'; END IF;
 IF (SELECT count(*) FROM santa_preview.integration_events WHERE owner_id='event-a')<>1 THEN RAISE EXCEPTION 'intermediate step emitted'; END IF;
 IF NOT santa_preview.decide_process('event-a',p,2,'approve','') THEN RAISE EXCEPTION 'final step failed'; END IF;
 IF NOT santa_preview.accept_document('event-a',d,sha,1) THEN RAISE EXCEPTION 'acceptance failed'; END IF;
 IF santa_preview.accept_document('event-a',d,sha,1) THEN RAISE EXCEPTION 'duplicate accepted'; END IF;
 IF (SELECT array_agg(kind ORDER BY sequence) FROM santa_preview.integration_events WHERE owner_id='event-a') IS DISTINCT FROM ARRAY['document.created','process.completed','document.accepted'] THEN RAISE EXCEPTION 'incorrect events'; END IF;
 IF (SELECT array_agg(sequence ORDER BY sequence) FROM santa_preview.integration_events WHERE owner_id='event-a') IS DISTINCT FROM ARRAY[1,2,3] THEN RAISE EXCEPTION 'incorrect sequence'; END IF;
 IF (SELECT count(*) FROM santa_preview.integration_events WHERE owner_id='event-b')<>1 THEN RAISE EXCEPTION 'cross-owner event'; END IF;
 INSERT INTO santa_preview.integration_keys(id,owner_id,slot,label,secret_hash,scope,expires_at) VALUES(k,'event-a',1,'Fixture',repeat('a',64),'events:read',now()+interval '1 day');
 SELECT * INTO result FROM santa_preview.reserve_integration_request(k,repeat('a',64),'events:read');
 IF result.authorized_owner IS DISTINCT FROM 'event-a' OR NOT result.allowed THEN RAISE EXCEPTION 'event auth failed'; END IF;
 SELECT * INTO result FROM santa_preview.reserve_integration_request(k,repeat('a',64),'documents:read');
 IF result.authorized_owner IS NOT NULL OR result.allowed THEN RAISE EXCEPTION 'event scope bypass'; END IF;
END $$;
ROLLBACK;
