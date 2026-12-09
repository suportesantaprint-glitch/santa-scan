BEGIN;
DO $$
DECLARE f uuid; d uuid; p uuid; other_f uuid; other_d uuid; rejected uuid;
BEGIN
 INSERT INTO santa_preview.folders(owner_id,name) VALUES('bpm-a','Fixture A') RETURNING id INTO f;
 INSERT INTO santa_preview.folders(owner_id,name) VALUES('bpm-b','Fixture B') RETURNING id INTO other_f;
 INSERT INTO santa_preview.documents(owner_id,folder_id,title,file_name,mime_type,sha256,content) VALUES('bpm-a',f,'Fixture','a.pdf','application/pdf',repeat('a',64),decode('255044462d','hex')) RETURNING id INTO d;
 INSERT INTO santa_preview.documents(owner_id,folder_id,title,file_name,mime_type,sha256,content) VALUES('bpm-b',other_f,'Fixture','b.pdf','application/pdf',repeat('b',64),decode('255044462d','hex')) RETURNING id INTO other_d;
 BEGIN
  INSERT INTO santa_preview.processes(owner_id,document_id,title,steps) VALUES('bpm-a',other_d,'Illegal',ARRAY['A']);
  RAISE EXCEPTION 'cross-owner document accepted';
 EXCEPTION WHEN foreign_key_violation THEN NULL;
 END;
 INSERT INTO santa_preview.processes(owner_id,document_id,title,steps) VALUES('bpm-a',d,'Fixture',ARRAY['A','B']) RETURNING id INTO p;
 INSERT INTO santa_preview.processes(owner_id,document_id,title,steps) VALUES('bpm-b',other_d,'Fixture',ARRAY['A','B']) RETURNING id INTO rejected;
 IF santa_preview.decide_process('bpm-b',p,1,'approve','') THEN RAISE EXCEPTION 'cross-owner approval'; END IF;
 IF santa_preview.decide_process('bpm-a',p,2,'approve','') THEN RAISE EXCEPTION 'out of order approval'; END IF;
 IF NOT santa_preview.decide_process('bpm-a',p,1,'approve','') THEN RAISE EXCEPTION 'first approval failed'; END IF;
 IF santa_preview.decide_process('bpm-a',p,1,'approve','') THEN RAISE EXCEPTION 'duplicate approval'; END IF;
 IF NOT santa_preview.decide_process('bpm-a',p,2,'approve','') THEN RAISE EXCEPTION 'second approval failed'; END IF;
 IF santa_preview.decide_process('bpm-a',p,3,'approve','') THEN RAISE EXCEPTION 'completed process advanced'; END IF;
 IF santa_preview.decide_process('bpm-b',rejected,1,'reject','') THEN RAISE EXCEPTION 'empty rejection'; END IF;
 IF NOT santa_preview.decide_process('bpm-b',rejected,1,'reject','Fixture reason') THEN RAISE EXCEPTION 'rejection failed'; END IF;
 IF santa_preview.decide_process('bpm-b',rejected,2,'approve','') THEN RAISE EXCEPTION 'rejected process advanced'; END IF;
 IF (SELECT count(*) FROM santa_preview.process_events WHERE process_id=p)<>2 THEN RAISE EXCEPTION 'incorrect audit count'; END IF;
END $$;
ROLLBACK;
