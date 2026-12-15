BEGIN;
DO $$
DECLARE d uuid:=gen_random_uuid(); other_d uuid:=gen_random_uuid(); rejected boolean;
BEGIN
 INSERT INTO santa_preview.webhook_destinations(id,owner_id,slot,label,endpoint_url) VALUES
 (d,'vault-a',1,'Fixture','https://erp.example.com/a'),(other_d,'vault-b',1,'Fixture','https://erp.example.com/b');
 INSERT INTO santa_preview.webhook_secret_generations(id,owner_id,destination_id,generation,key_id,nonce,ciphertext,auth_tag) VALUES
 (gen_random_uuid(),'vault-a',d,1,'fixture',repeat('A',16),repeat('A',43),repeat('A',22));
 rejected:=false;
 BEGIN
  INSERT INTO santa_preview.webhook_secret_generations(id,owner_id,destination_id,generation,key_id,nonce,ciphertext,auth_tag) VALUES
  (gen_random_uuid(),'vault-a',other_d,1,'fixture',repeat('B',16),repeat('A',43),repeat('A',22));
 EXCEPTION WHEN foreign_key_violation THEN rejected:=true;
 END;
 IF NOT rejected THEN RAISE EXCEPTION 'cross-owner secret accepted'; END IF;
 rejected:=false;
 BEGIN
  INSERT INTO santa_preview.webhook_secret_generations(id,owner_id,destination_id,generation,key_id,nonce,ciphertext,auth_tag) VALUES
  (gen_random_uuid(),'vault-a',d,2,'fixture',repeat('A',16),repeat('A',43),repeat('A',22));
 EXCEPTION WHEN unique_violation THEN rejected:=true;
 END;
 IF NOT rejected THEN RAISE EXCEPTION 'nonce reuse accepted'; END IF;
 rejected:=false;
 BEGIN
  INSERT INTO santa_preview.webhook_secret_generations(id,owner_id,destination_id,generation,key_id,nonce,ciphertext,auth_tag) VALUES
  (gen_random_uuid(),'vault-a',d,1,'fixture',repeat('C',16),repeat('A',43),repeat('A',22));
 EXCEPTION WHEN unique_violation THEN rejected:=true;
 END;
 IF NOT rejected THEN RAISE EXCEPTION 'duplicate generation accepted'; END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='santa_preview_runtime') THEN
  IF EXISTS(SELECT 1 FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) privilege WHERE has_table_privilege('santa_preview_runtime','santa_preview.webhook_secret_generations',privilege)) THEN
   RAISE EXCEPTION 'portal runtime has vault access';
  END IF;
 END IF;
END $$;
ROLLBACK;
