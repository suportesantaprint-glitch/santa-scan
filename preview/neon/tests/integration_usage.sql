BEGIN;
DO $$
DECLARE a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); result record; i integer; today date:=(statement_timestamp() AT TIME ZONE 'UTC')::date;
BEGIN
 INSERT INTO santa_preview.integration_keys(id,owner_id,slot,label,secret_hash,scope,expires_at)
 VALUES(a,'quota-a',1,'Fixture',repeat('a',64),'documents:read',now()+interval '7 days'),
 (b,'quota-b',1,'Fixture',repeat('b',64),'processes:read',now()+interval '7 days');
 SELECT * INTO result FROM santa_preview.reserve_integration_request(a,repeat('b',64),'documents:read');
 IF result.authorized_owner IS NOT NULL OR result.allowed THEN RAISE EXCEPTION 'invalid key admitted'; END IF;
 SELECT * INTO result FROM santa_preview.reserve_integration_request(a,repeat('a',64),'processes:read');
 IF result.authorized_owner IS NOT NULL OR result.allowed THEN RAISE EXCEPTION 'scope bypass'; END IF;
 IF EXISTS(SELECT 1 FROM santa_preview.integration_usage WHERE key_id=a) THEN RAISE EXCEPTION 'invalid calls consumed quota'; END IF;
 FOR i IN 1..60 LOOP
  SELECT * INTO result FROM santa_preview.reserve_integration_request(a,repeat('a',64),'documents:read');
  IF result.authorized_owner IS DISTINCT FROM 'quota-a' OR NOT result.allowed THEN RAISE EXCEPTION 'valid quota denied at %',i; END IF;
 END LOOP;
 SELECT * INTO result FROM santa_preview.reserve_integration_request(a,repeat('a',64),'documents:read');
 IF result.allowed OR result.authorized_owner IS DISTINCT FROM 'quota-a' THEN RAISE EXCEPTION 'minute limit failed'; END IF;
 IF (SELECT total_requests FROM santa_preview.integration_usage WHERE key_id=a AND usage_day=today)<>60 THEN RAISE EXCEPTION 'incorrect total'; END IF;
 SELECT * INTO result FROM santa_preview.reserve_integration_request(b,repeat('b',64),'processes:read');
 IF NOT result.allowed OR result.authorized_owner IS DISTINCT FROM 'quota-b' THEN RAISE EXCEPTION 'other key affected'; END IF;
 INSERT INTO santa_preview.integration_revocations(owner_id,key_id) VALUES('quota-a',a);
 SELECT * INTO result FROM santa_preview.reserve_integration_request(a,repeat('a',64),'documents:read');
 IF result.allowed OR result.authorized_owner IS NOT NULL THEN RAISE EXCEPTION 'revoked key admitted'; END IF;
END $$;
ROLLBACK;
