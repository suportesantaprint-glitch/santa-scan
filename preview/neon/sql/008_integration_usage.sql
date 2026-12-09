BEGIN;
CREATE TABLE santa_preview.integration_usage (
 owner_id text NOT NULL,
 key_id uuid NOT NULL,
 usage_day date NOT NULL,
 minute_start timestamptz NOT NULL,
 minute_count integer NOT NULL CHECK(minute_count BETWEEN 1 AND 60),
 total_requests integer NOT NULL CHECK(total_requests BETWEEN 1 AND 1000 AND total_requests>=minute_count),
 last_seen timestamptz NOT NULL,
 PRIMARY KEY(owner_id,key_id,usage_day),
 FOREIGN KEY(owner_id,key_id) REFERENCES santa_preview.integration_keys(owner_id,id),
 CHECK(usage_day=(minute_start AT TIME ZONE 'UTC')::date),
 CHECK(last_seen>=minute_start AND last_seen<minute_start+interval '1 minute')
);
CREATE FUNCTION santa_preview.reserve_integration_request(key_identifier uuid,digest text,requested_scope text)
RETURNS TABLE(authorized_owner text,allowed boolean) LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path=pg_catalog,santa_preview AS $$
 WITH identity AS MATERIALIZED (
  SELECT santa_preview.integration_owner(key_identifier,digest,requested_scope) AS owner_id,
   statement_timestamp() AS request_time
 ), admitted AS (
  INSERT INTO santa_preview.integration_usage AS u(owner_id,key_id,usage_day,minute_start,minute_count,total_requests,last_seen)
  SELECT owner_id,key_identifier,(request_time AT TIME ZONE 'UTC')::date,date_trunc('minute',request_time),1,1,request_time
  FROM identity WHERE owner_id IS NOT NULL
  ON CONFLICT(owner_id,key_id,usage_day) DO UPDATE SET
    minute_start=EXCLUDED.minute_start,
    minute_count=CASE WHEN u.minute_start=EXCLUDED.minute_start THEN u.minute_count+1 ELSE 1 END,
    total_requests=u.total_requests+1,
    last_seen=GREATEST(u.last_seen,EXCLUDED.last_seen)
  WHERE u.total_requests<1000 AND u.minute_start<=EXCLUDED.minute_start
    AND (u.minute_start<EXCLUDED.minute_start OR u.minute_count<60)
  RETURNING owner_id
 )
 SELECT i.owner_id,EXISTS(SELECT 1 FROM admitted) FROM identity i;
$$;
REVOKE ALL ON santa_preview.integration_usage FROM PUBLIC;
REVOKE ALL ON FUNCTION santa_preview.reserve_integration_request(uuid,text,text) FROM PUBLIC;
COMMIT;
