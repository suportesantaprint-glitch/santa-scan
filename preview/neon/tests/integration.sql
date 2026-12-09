BEGIN;
DO $$
DECLARE a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); expired uuid:=gen_random_uuid();
BEGIN
 INSERT INTO santa_preview.integration_keys(id,owner_id,slot,label,secret_hash,scope,expires_at)
 VALUES(a,'erp-a',1,'Fixture',repeat('a',64),'documents:read',now()+interval '7 days'),
 (b,'erp-b',1,'Fixture',repeat('b',64),'processes:read',now()+interval '7 days');
 INSERT INTO santa_preview.integration_keys(id,owner_id,slot,label,secret_hash,scope,created_at,expires_at)
 VALUES(expired,'erp-a',2,'Expired',repeat('c',64),'documents:read',now()-interval '2 days',now()-interval '1 day');
 IF santa_preview.integration_owner(a,repeat('a',64),'documents:read') IS DISTINCT FROM 'erp-a' THEN RAISE EXCEPTION 'valid key failed'; END IF;
 IF santa_preview.integration_owner(a,repeat('a',64),'processes:read') IS NOT NULL THEN RAISE EXCEPTION 'scope bypass'; END IF;
 IF santa_preview.integration_owner(a,repeat('b',64),'documents:read') IS NOT NULL THEN RAISE EXCEPTION 'wrong digest'; END IF;
 IF santa_preview.integration_owner(expired,repeat('c',64),'documents:read') IS NOT NULL THEN RAISE EXCEPTION 'expired key accepted'; END IF;
 BEGIN
  INSERT INTO santa_preview.integration_revocations(owner_id,key_id) VALUES('erp-b',a);
  RAISE EXCEPTION 'cross-owner revocation accepted';
 EXCEPTION WHEN foreign_key_violation THEN NULL;
 END;
 INSERT INTO santa_preview.integration_revocations(owner_id,key_id) VALUES('erp-a',a);
 IF santa_preview.integration_owner(a,repeat('a',64),'documents:read') IS NOT NULL THEN RAISE EXCEPTION 'revoked key accepted'; END IF;
 IF santa_preview.integration_owner(b,repeat('b',64),'processes:read') IS DISTINCT FROM 'erp-b' THEN RAISE EXCEPTION 'other key affected'; END IF;
END $$;
ROLLBACK;
