-- Canonical fixture body; run only inside a guarded provisioning/reset transaction.
-- Defence in depth: even direct execution must target a provisioned, empty slot.
DO $fixture_guard$ BEGIN
    IF current_database() NOT IN ('devflow_public_demo_a', 'devflow_public_demo_b') THEN
        RAISE EXCEPTION 'Canonical fixture requires an allowlisted demo slot';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM devflow_demo_control.slot_identity
        WHERE singleton AND database_name = current_database()) THEN
        RAISE EXCEPTION 'Canonical fixture requires a provisioned slot identity';
    END IF;
    IF EXISTS (SELECT 1 FROM collaborators) OR EXISTS (SELECT 1 FROM projects)
        OR EXISTS (SELECT 1 FROM tasks) OR EXISTS (SELECT 1 FROM internal_programs)
        OR EXISTS (SELECT 1 FROM documents) OR EXISTS (SELECT 1 FROM attachments)
        OR EXISTS (SELECT 1 FROM project_memberships) OR EXISTS (SELECT 1 FROM attachment_cleanup_queue) THEN
        RAISE EXCEPTION 'Canonical fixture requires empty tables';
    END IF;
END $fixture_guard$;

-- Random high-entropy secrets are hashed and discarded, never displayed or returned.
-- Future lease allocation will issue a server-side session for the visitor account.
INSERT INTO collaborators (name, email, password, role, system_role, active)
SELECT name, email, '{bcrypt}' || crypt(encode(gen_random_bytes(32), 'hex'), gen_salt('bf', 10)),
       role, 'USER', TRUE
FROM (VALUES
    ('Demo Visitor', 'visitor@workspace.example', 'Software Developer'),
    ('Alex Morgan', 'alex@workspace.example', 'Engineering Lead'),
    ('Sam Rivera', 'sam@workspace.example', 'Backend Developer'),
    ('Taylor Chen', 'taylor@workspace.example', 'Frontend Developer'),
    ('Jordan Ellis', 'jordan@workspace.example', 'Quality Engineer'),
    ('Casey Reed', 'casey@workspace.example', 'Platform Engineer')
) AS fixture(name, email, role);

INSERT INTO projects (name, description, status, start_date, end_date, manager_id)
SELECT f.name, f.description, f.status, CURRENT_DATE + f.start_offset,
       CURRENT_DATE + f.end_offset, c.id
FROM (VALUES
    ('Product Release', 'Deliver a fictional customer workspace release, from implementation to acceptance testing.', 'IN_PROGRESS', -10, 12, 'visitor'),
    ('API Reliability', 'Improve API validation, error handling and operational reliability.', 'IN_PROGRESS', -8, 8, 'sam'),
    ('Design System', 'Maintain reusable accessible components and consistent interaction patterns.', 'IN_PROGRESS', -4, 18, 'alex'),
    ('Platform Sandbox', 'Restricted synthetic workspace for permission demonstrations.', 'PLANNED', 3, 21, 'casey')
) AS f(name, description, status, start_offset, end_offset, person)
JOIN collaborators c ON c.email = f.person || '@workspace.example';

INSERT INTO project_memberships (project_id, collaborator_id, role, status)
SELECT p.id, c.id, f.role, 'ACTIVE'
FROM (VALUES
    ('Product Release', 'visitor', 'OWNER'),
    ('Product Release', 'alex', 'MANAGER'),
    ('Product Release', 'sam', 'CONTRIBUTOR'),
    ('Product Release', 'taylor', 'CONTRIBUTOR'),
    ('Product Release', 'jordan', 'VIEWER'),
    ('API Reliability', 'sam', 'OWNER'),
    ('API Reliability', 'visitor', 'MANAGER'),
    ('API Reliability', 'alex', 'CONTRIBUTOR'),
    ('API Reliability', 'jordan', 'CONTRIBUTOR'),
    ('Design System', 'alex', 'OWNER'),
    ('Design System', 'visitor', 'CONTRIBUTOR'),
    ('Design System', 'taylor', 'MANAGER'),
    ('Design System', 'jordan', 'VIEWER'),
    ('Platform Sandbox', 'casey', 'OWNER')
) AS f(project_name, person, role)
JOIN projects p ON p.name = f.project_name
JOIN collaborators c ON c.email = f.person || '@workspace.example';

INSERT INTO tasks (title, description, status, priority, project_id, assignee_id,
                   planned_start_date, due_date, total_time_seconds, created_at, updated_at)
SELECT f.title, f.description, f.status, f.priority, p.id, c.id,
       CURRENT_DATE + f.start_offset, CURRENT_DATE + f.end_offset, f.seconds,
       CURRENT_DATE - INTERVAL '10 days', CURRENT_TIMESTAMP - f.age * INTERVAL '1 hour'
FROM (VALUES
    ('Product Release', 'visitor', 'Define release acceptance criteria', 'Agree on observable success criteria for the release.', 'COMPLETED', 'HIGH', -9, -6, 5400, 72),
    ('Product Release', 'taylor', 'Implement responsive workspace navigation', 'Verify keyboard and mobile navigation.', 'IN_PROGRESS', 'HIGH', -2, 4, 14400, 2),
    ('Product Release', 'visitor', 'Review release checklist', 'Review the acceptance checklist and document open risks.', 'REVIEW', 'HIGH', -3, 1, 7200, 1),
    ('Product Release', 'sam', 'Prepare release API responses', 'Confirm the response contracts used by the workspace.', 'PENDING', 'MEDIUM', 3, 8, 0, 12),
    ('Product Release', 'alex', 'Draft release notes', 'Summarise the fictional release for the team.', 'PENDING', 'LOW', 6, 10, 0, 16),
    ('Product Release', 'visitor', 'Resolve stale acceptance feedback', 'An overdue example for the dashboard and calendar.', 'IN_PROGRESS', 'HIGH', -6, -2, 3600, 5),
    ('API Reliability', 'sam', 'Add resource authorisation tests', 'Cover allowed and denied access to project resources.', 'COMPLETED', 'HIGH', -7, -4, 10800, 48),
    ('API Reliability', 'visitor', 'Review API error handling', 'Review predictable and localised API error responses.', 'REVIEW', 'MEDIUM', -2, 3, 5400, 3),
    ('API Reliability', 'jordan', 'Run PostgreSQL integration checks', 'Exercise persistence and referential integrity.', 'IN_PROGRESS', 'HIGH', -1, 5, 7200, 6),
    ('API Reliability', 'alex', 'Document operational limits', 'Record request and resource limits for the service.', 'PENDING', 'MEDIUM', 2, 7, 0, 18),
    ('API Reliability', NULL, 'Investigate slow dashboard queries', 'Unassigned backlog item without a planned date.', 'PENDING', 'LOW', NULL, NULL, 0, 20),
    ('Design System', 'taylor', 'Build accessible form controls', 'Review labels, focus and error states.', 'COMPLETED', 'HIGH', -4, -1, 9000, 40),
    ('Design System', 'visitor', 'Review colour contrast', 'Check light and dark theme combinations.', 'IN_PROGRESS', 'MEDIUM', 0, 4, 2700, 4),
    ('Design System', 'alex', 'Document component usage', 'Write usage notes and interaction examples.', 'REVIEW', 'MEDIUM', 1, 6, 3600, 8),
    ('Design System', 'taylor', 'Prepare responsive layout examples', 'Cover desktop, tablet and mobile layouts.', 'PENDING', 'LOW', 5, 11, 0, 24),
    ('Platform Sandbox', 'casey', 'Restricted platform review', 'Synthetic resource outside the visitor membership.', 'PENDING', 'LOW', 4, 9, 0, 30),
    (NULL, 'visitor', 'Prepare personal development notes', 'A standalone task assigned to the demo visitor.', 'PENDING', 'MEDIUM', NULL, NULL, 0, 14)
) AS f(project_name, person, title, description, status, priority, start_offset, end_offset, seconds, age)
LEFT JOIN projects p ON p.name = f.project_name
LEFT JOIN collaborators c ON c.email = f.person || '@workspace.example';

INSERT INTO internal_programs (name, description, area, status, start_date, end_date, manager_id)
SELECT 'Engineering Quality', 'Synthetic programme for continuous improvement.', 'Engineering', 'ACTIVE',
       CURRENT_DATE - 7, CURRENT_DATE + 30, id
FROM collaborators WHERE email = 'alex@workspace.example';

INSERT INTO documents (title, content, project_id)
SELECT f.title, f.content, p.id FROM (VALUES
    ('Product Release', 'Release brief', 'Scope: navigation, task planning and a fictional release checklist. Acceptance: persisted changes, keyboard access and clear feedback.'),
    ('Product Release', 'Decision record: task workflow', 'Pending, In Progress, Review and Completed represent the team workflow. Review is a separate stage before completion.'),
    ('API Reliability', 'API review notes', 'Authorise requests on the server. Validate input and return consistent errors. Test against PostgreSQL.'),
    ('Design System', 'Component guidelines', 'Use accessible labels, visible focus, consistent spacing and responsive layouts.'),
    ('Platform Sandbox', 'Restricted platform notes', 'Synthetic private document used to verify membership boundaries.')
) AS f(project_name, title, content)
JOIN projects p ON p.name = f.project_name;
INSERT INTO documents (title, content, task_id)
SELECT f.title, f.content, t.id FROM (VALUES
    ('Review release checklist', 'Acceptance checklist', 'Confirm the expected workflow, review test evidence and record any open issues.'),
    ('Review API error handling', 'Error contract checklist', 'Check status codes, validation messages and safe error responses.'),
    ('Prepare personal development notes', 'Personal notes', 'Record learning goals and follow-up tasks for the fictional workspace.')
) AS f(task_title, title, content)
JOIN tasks t ON t.title = f.task_title;

-- Fail atomically if a fixture relationship or count is not as intended.
DO $$ BEGIN
    IF (SELECT count(*) FROM collaborators) <> 6 OR (SELECT count(*) FROM projects) <> 4
        OR (SELECT count(*) FROM project_memberships) <> 14 OR (SELECT count(*) FROM tasks) <> 17
        OR (SELECT count(*) FROM documents) <> 8 OR (SELECT count(*) FROM internal_programs) <> 1
        OR EXISTS (SELECT 1 FROM attachments) OR EXISTS (SELECT 1 FROM attachment_cleanup_queue)
        OR EXISTS (SELECT 1 FROM collaborators WHERE system_role <> 'USER' OR NOT active)
        OR (SELECT count(*) FROM project_memberships m JOIN collaborators c ON c.id=m.collaborator_id
            WHERE c.email='visitor@workspace.example' AND m.status='ACTIVE') <> 3
        OR EXISTS (SELECT 1 FROM projects p WHERE NOT EXISTS (SELECT 1 FROM project_memberships m
            WHERE m.project_id=p.id AND m.collaborator_id=p.manager_id AND m.status='ACTIVE'
              AND m.role IN ('OWNER','MANAGER')))
        OR EXISTS (SELECT 1 FROM tasks t WHERE t.project_id IS NOT NULL AND t.assignee_id IS NOT NULL
            AND NOT EXISTS (SELECT 1 FROM project_memberships m WHERE m.project_id=t.project_id
                AND m.collaborator_id=t.assignee_id AND m.status='ACTIVE')) THEN
        RAISE EXCEPTION 'Public demo fixture integrity check failed';
    END IF;
END $$;
