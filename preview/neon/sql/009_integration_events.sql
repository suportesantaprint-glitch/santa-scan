BEGIN;
ALTER TABLE santa_preview.integration_keys DROP CONSTRAINT integration_keys_scope_check;
ALTER TABLE santa_preview.integration_keys ADD CONSTRAINT integration_keys_scope_check CHECK(scope IN ('documents:read','processes:read','events:read'));
CREATE TABLE santa_preview.integration_event_counters (
 owner_id text PRIMARY KEY CHECK(length(owner_id) BETWEEN 1 AND 256),
 last_sequence integer NOT NULL CHECK(last_sequence>0)
);
CREATE TABLE santa_preview.integration_events (
 owner_id text NOT NULL,
 sequence integer NOT NULL CHECK(sequence>0),
 kind text NOT NULL CHECK(kind IN ('document.created','process.completed','process.rejected','process.cancelled','document.accepted')),
 entity_id uuid NOT NULL,
 document_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
 PRIMARY KEY(owner_id,sequence),
 UNIQUE(owner_id,kind,entity_id),
 FOREIGN KEY(owner_id,document_id) REFERENCES santa_preview.documents(owner_id,id)
);
-- The counter row serializes writers for the same owner until commit.
-- Counter and event inserts are part of the original document/decision transaction.
CREATE FUNCTION santa_preview.capture_integration_event()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,santa_preview AS $$
DECLARE event_kind text; entity uuid; doc uuid; next_sequence integer;
BEGIN
 IF TG_TABLE_SCHEMA<>'santa_preview' OR TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Unexpected event source'; END IF;
 IF TG_TABLE_NAME='documents' THEN
  event_kind:='document.created'; entity:=NEW.id; doc:=NEW.id;
 ELSIF TG_TABLE_NAME='document_acceptances' THEN
  event_kind:='document.accepted'; entity:=NEW.id; doc:=NEW.document_id;
 ELSIF TG_TABLE_NAME='process_events' THEN
  entity:=NEW.process_id;
  SELECT p.document_id INTO STRICT doc FROM santa_preview.processes p WHERE p.owner_id=NEW.owner_id AND p.id=NEW.process_id;
  IF NEW.decision='reject' THEN event_kind:='process.rejected';
  ELSIF NEW.decision='cancel' THEN event_kind:='process.cancelled';
  ELSIF NEW.decision='approve' AND EXISTS(SELECT 1 FROM santa_preview.processes p WHERE p.owner_id=NEW.owner_id AND p.id=NEW.process_id AND cardinality(p.steps)=NEW.step_no) THEN event_kind:='process.completed';
  ELSE RETURN NEW;
  END IF;
 ELSE RAISE EXCEPTION 'Unexpected event source';
 END IF;
 INSERT INTO santa_preview.integration_event_counters AS c(owner_id,last_sequence)
 VALUES(NEW.owner_id,1) ON CONFLICT(owner_id) DO UPDATE SET last_sequence=c.last_sequence+1
 RETURNING last_sequence INTO next_sequence;
 INSERT INTO santa_preview.integration_events(owner_id,sequence,kind,entity_id,document_id)
 VALUES(NEW.owner_id,next_sequence,event_kind,entity,doc);
 RETURN NEW;
END;
$$;
REVOKE ALL ON santa_preview.integration_event_counters,santa_preview.integration_events FROM PUBLIC;
REVOKE ALL ON FUNCTION santa_preview.capture_integration_event() FROM PUBLIC;
CREATE TRIGGER preview_document_integration_event AFTER INSERT ON santa_preview.documents FOR EACH ROW EXECUTE FUNCTION santa_preview.capture_integration_event();
CREATE TRIGGER preview_process_integration_event AFTER INSERT ON santa_preview.process_events FOR EACH ROW EXECUTE FUNCTION santa_preview.capture_integration_event();
CREATE TRIGGER preview_acceptance_integration_event AFTER INSERT ON santa_preview.document_acceptances FOR EACH ROW EXECUTE FUNCTION santa_preview.capture_integration_event();
COMMIT;
