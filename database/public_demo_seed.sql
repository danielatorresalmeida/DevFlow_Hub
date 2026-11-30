-- Public-demo candidate: synthetic data only. No known passwords or ADMIN.
-- Apply database/devflow_hub.sql to a NEW disposable slot first.
-- This is a fresh-only seed, NOT a reset or migration script.
\set ON_ERROR_STOP on
BEGIN;
DO $$ BEGIN
    IF current_database() NOT IN ('devflow_public_demo_a', 'devflow_public_demo_b') THEN
        RAISE EXCEPTION 'Public demo seed requires an allowlisted disposable slot database';
    END IF;
END $$;
LOCK TABLE collaborators, projects, tasks, internal_programs, documents,
    attachments, project_memberships, attachment_cleanup_queue IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM collaborators) OR EXISTS (SELECT 1 FROM projects)
        OR EXISTS (SELECT 1 FROM tasks) OR EXISTS (SELECT 1 FROM internal_programs)
        OR EXISTS (SELECT 1 FROM documents) OR EXISTS (SELECT 1 FROM attachments)
        OR EXISTS (SELECT 1 FROM project_memberships) OR EXISTS (SELECT 1 FROM attachment_cleanup_queue) THEN
        RAISE EXCEPTION 'Public demo seed requires an empty slot; no existing data will be reset';
    END IF;
END $$;

-- Provisioning marker is outside the public schema and inaccessible to application roles.
-- Generate a fresh identity once; trusted maintenance receives it out of band.
CREATE SCHEMA devflow_demo_control;
REVOKE ALL ON SCHEMA devflow_demo_control FROM PUBLIC;
CREATE TABLE devflow_demo_control.slot_identity (
    singleton boolean PRIMARY KEY CHECK (singleton),
    marker uuid NOT NULL UNIQUE,
    database_name text NOT NULL CHECK (database_name IN ('devflow_public_demo_a', 'devflow_public_demo_b'))
);
REVOKE ALL ON TABLE devflow_demo_control.slot_identity FROM PUBLIC;
INSERT INTO devflow_demo_control.slot_identity (singleton, marker, database_name)
VALUES (TRUE, gen_random_uuid(), current_database());

\ir ../backend/src/main/resources/demo/public-demo-fixture.sql
COMMIT;
