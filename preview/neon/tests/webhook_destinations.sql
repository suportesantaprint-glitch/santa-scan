BEGIN;
DO $$
DECLARE a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); failed boolean;
BEGIN
 INSERT INTO santa_preview.webhook_destinations(id,owner_id,slot,label,endpoint_url) VALUES(a,'webhook-a',1,'ERP','https://erp.example.com/hooks'),(b,'webhook-b',1,'ERP','https://erp.example.com/hooks');
 failed:=false;
 BEGIN
  INSERT INTO santa_preview.webhook_revocations(owner_id,destination_id) VALUES('webhook-a',b);
 EXCEPTION WHEN foreign_key_violation THEN failed:=true;
 END;
 IF NOT failed THEN RAISE EXCEPTION 'cross-owner revocation accepted'; END IF;
 INSERT INTO santa_preview.webhook_revocations(owner_id,destination_id) VALUES('webhook-a',a) ON CONFLICT DO NOTHING;
 INSERT INTO santa_preview.webhook_revocations(owner_id,destination_id) VALUES('webhook-a',a) ON CONFLICT DO NOTHING;
 IF (SELECT count(*) FROM santa_preview.webhook_revocations WHERE owner_id='webhook-a')<>1 THEN RAISE EXCEPTION 'revocation not idempotent'; END IF;
 failed:=false;
 BEGIN
  INSERT INTO santa_preview.webhook_destinations(id,owner_id,slot,label,endpoint_url) VALUES(gen_random_uuid(),'webhook-a',2,'Duplicate','https://erp.example.com/hooks');
 EXCEPTION WHEN unique_violation THEN failed:=true;
 END;
 IF NOT failed THEN RAISE EXCEPTION 'duplicate endpoint accepted'; END IF;
 failed:=false;
 BEGIN
  INSERT INTO santa_preview.webhook_destinations(id,owner_id,slot,label,endpoint_url) VALUES(gen_random_uuid(),'webhook-a',11,'Overflow','https://erp.example.com/other');
 EXCEPTION WHEN check_violation THEN failed:=true;
 END;
 IF NOT failed THEN RAISE EXCEPTION 'slot limit bypass'; END IF;
END $$;
ROLLBACK;
