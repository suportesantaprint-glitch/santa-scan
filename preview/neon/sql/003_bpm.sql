BEGIN;
CREATE UNIQUE INDEX IF NOT EXISTS preview_documents_owner_id ON santa_preview.documents(owner_id,id);
CREATE TABLE santa_preview.processes (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 owner_id text NOT NULL CHECK (length(owner_id) BETWEEN 1 AND 256),
 document_id uuid NOT NULL,
 title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 120),
 steps text[] NOT NULL CHECK (cardinality(steps) BETWEEN 1 AND 5 AND array_ndims(steps)=1 AND array_position(steps,NULL) IS NULL),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(owner_id,id), UNIQUE(owner_id,document_id),
 FOREIGN KEY(owner_id,document_id) REFERENCES santa_preview.documents(owner_id,id)
);
CREATE TABLE santa_preview.process_events (
 owner_id text NOT NULL,
 process_id uuid NOT NULL,
 step_no integer NOT NULL CHECK (step_no BETWEEN 1 AND 5),
 decision text NOT NULL CHECK (decision IN ('approve','reject','cancel')),
 note text NOT NULL DEFAULT '' CHECK (length(note)<=500),
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(owner_id,process_id,step_no),
 FOREIGN KEY(owner_id,process_id) REFERENCES santa_preview.processes(owner_id,id),
 CHECK (decision='approve' OR length(btrim(note))>0)
);
CREATE INDEX preview_processes_owner_created ON santa_preview.processes(owner_id,created_at DESC);
-- Atomic append-only transition; duplicate/concurrent decisions cannot advance twice.
CREATE FUNCTION santa_preview.decide_process(actor text, target uuid, expected_step integer, verdict text, rationale text)
RETURNS boolean LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,santa_preview AS $$
 WITH candidate AS (
  SELECT p.owner_id,p.id
  FROM santa_preview.processes p
  WHERE p.owner_id=actor AND p.id=target AND expected_step BETWEEN 1 AND cardinality(p.steps)
    AND verdict IN ('approve','reject','cancel') AND rationale IS NOT NULL AND length(rationale)<=500
    AND (verdict='approve' OR length(btrim(rationale))>0)
    AND NOT EXISTS (SELECT 1 FROM santa_preview.process_events e WHERE e.owner_id=p.owner_id AND e.process_id=p.id AND e.decision<>'approve')
    AND expected_step=1+(SELECT count(*) FROM santa_preview.process_events e WHERE e.owner_id=p.owner_id AND e.process_id=p.id)
 ), added AS (
  INSERT INTO santa_preview.process_events(owner_id,process_id,step_no,decision,note)
  SELECT owner_id,id,expected_step,verdict,rationale FROM candidate
  ON CONFLICT(owner_id,process_id,step_no) DO NOTHING RETURNING 1
 )
 SELECT EXISTS(SELECT 1 FROM added);
$$;
REVOKE ALL ON FUNCTION santa_preview.decide_process(text,uuid,integer,text,text) FROM PUBLIC;
COMMIT;
