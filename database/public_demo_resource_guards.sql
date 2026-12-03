\set ON_ERROR_STOP on
-- Install only on a freshly provisioned, disposable demo slot, as its owner.
-- This is not a migration for the ordinary application database.
BEGIN;

DO $guard$
BEGIN
    IF current_database() NOT IN ('devflow_public_demo_a', 'devflow_public_demo_b') THEN
        RAISE EXCEPTION 'Resource guards require an allowlisted demo slot';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM devflow_demo_control.slot_identity
        WHERE singleton AND database_name = current_database()) THEN
        RAISE EXCEPTION 'Resource guards require a provisioned demo identity';
    END IF;
END
$guard$;

LOCK TABLE public.projects, public.tasks, public.documents, public.project_memberships
    IN ACCESS EXCLUSIVE MODE;

-- A private counter row is updated atomically by each successful insert/delete.
-- Concurrent writes serialize on that row; rollback also rolls back the count.
CREATE TABLE devflow_demo_control.record_budget (
    table_name text PRIMARY KEY,
    used integer NOT NULL CHECK (used >= 0),
    maximum integer NOT NULL CHECK (maximum > 0),
    CHECK (used <= maximum)
);
REVOKE ALL ON TABLE devflow_demo_control.record_budget FROM PUBLIC;
INSERT INTO devflow_demo_control.record_budget (table_name, used, maximum)
VALUES ('projects', (SELECT count(*) FROM public.projects), 25),
       ('tasks', (SELECT count(*) FROM public.tasks), 100),
       ('documents', (SELECT count(*) FROM public.documents), 60),
       ('project_memberships', (SELECT count(*) FROM public.project_memberships), 150);

CREATE FUNCTION devflow_demo_control.maintain_record_budget()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, devflow_demo_control
AS $budget$
BEGIN
    IF TG_TABLE_SCHEMA <> 'public' OR TG_TABLE_NAME NOT IN
        ('projects', 'tasks', 'documents', 'project_memberships') THEN
        RAISE EXCEPTION 'Unexpected demo quota target';
    END IF;
    IF TG_OP = 'INSERT' THEN
        UPDATE devflow_demo_control.record_budget
        SET used = used + 1
        WHERE table_name = TG_TABLE_NAME AND used < maximum;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Demo record quota exceeded' USING ERRCODE = '23514';
        END IF;
    ELSIF TG_OP = 'DELETE' THEN
        UPDATE devflow_demo_control.record_budget
        SET used = used - 1
        WHERE table_name = TG_TABLE_NAME AND used > 0;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Demo record quota counter is inconsistent' USING ERRCODE = '23514';
        END IF;
    ELSIF TG_OP = 'TRUNCATE' THEN
        UPDATE devflow_demo_control.record_budget SET used = 0 WHERE table_name = TG_TABLE_NAME;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Demo record quota counter is missing' USING ERRCODE = '23514';
        END IF;
    ELSE
        RAISE EXCEPTION 'Unexpected demo quota operation';
    END IF;
    RETURN NULL;
END
$budget$;
REVOKE ALL ON FUNCTION devflow_demo_control.maintain_record_budget() FROM PUBLIC;

DO $triggers$
DECLARE target text;
BEGIN
    FOREACH target IN ARRAY ARRAY['projects','tasks','documents','project_memberships']
    LOOP
        EXECUTE format('CREATE TRIGGER demo_record_budget_rows AFTER INSERT OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION devflow_demo_control.maintain_record_budget()', target);
        EXECUTE format('CREATE TRIGGER demo_record_budget_truncate AFTER TRUNCATE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION devflow_demo_control.maintain_record_budget()', target);
    END LOOP;
END
$triggers$;

-- Byte limits (not character counts) also cover writes bypassing the HTTP API.
ALTER TABLE public.projects ADD CONSTRAINT demo_project_description_budget
    CHECK (octet_length(description) <= 8192);
ALTER TABLE public.tasks ADD CONSTRAINT demo_task_description_budget
    CHECK (octet_length(description) <= 8192);
ALTER TABLE public.documents ADD CONSTRAINT demo_document_content_budget
    CHECK (octet_length(content) <= 16384);

COMMIT;
