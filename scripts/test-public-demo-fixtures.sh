#!/usr/bin/env bash
# Runs only in the disposable GitHub Actions PostgreSQL service.
# Does not drop databases or roles; fresh creation must succeed.
set -euo pipefail
if [[ "${GITHUB_ACTIONS:-}" != true || "${PGHOST:-}" != 127.0.0.1 || "${PGDATABASE:-}" != devflow_demo || "${PGUSER:-}" != postgres ]]; then
  echo "This test requires the disposable GitHub Actions PostgreSQL service." >&2
  exit 1
fi
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
seed="$root/database/public_demo_seed.sql"
schema="$root/database/devflow_hub.sql"
psql_cmd=(psql -X -v ON_ERROR_STOP=1)
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

# Wrong database must be rejected before the seed can write.
if "${psql_cmd[@]}" -d devflow_demo -f "$seed" >"$tmp/refusal.log" 2>&1; then
  echo "Seed unexpectedly accepted local demo database" >&2; exit 1
fi
grep -q 'Public demo seed requires an allowlisted' "$tmp/refusal.log"

for slot in a b; do
  db="devflow_public_demo_$slot"
  createdb "$db"
  "${psql_cmd[@]}" -d "$db" -f "$schema" >/dev/null
  "${psql_cmd[@]}" -d "$db" -f "$seed" >/dev/null
  # A repeat is deliberately refused, not a destructive reset.
  if "${psql_cmd[@]}" -d "$db" -f "$seed" >"$tmp/repeat.log" 2>&1; then
    echo "Seed unexpectedly accepted a populated slot" >&2; exit 1
  fi
  grep -q 'Public demo seed requires an empty slot' "$tmp/repeat.log"

  "${psql_cmd[@]}" -d "$db" <<'SQL'
DO $$ DECLARE visitor bigint; BEGIN
    SELECT id INTO STRICT visitor FROM collaborators WHERE email='visitor@workspace.example';
    IF (SELECT count(*) FROM collaborators) <> 6
        OR (SELECT count(*) FROM projects) <> 4
        OR (SELECT count(*) FROM tasks) <> 17
        OR (SELECT count(*) FROM documents) <> 8
        OR (SELECT count(*) FROM project_memberships) <> 14
        OR (SELECT count(*) FROM internal_programs) <> 1
        OR EXISTS (SELECT 1 FROM attachments)
        OR EXISTS (SELECT 1 FROM attachment_cleanup_queue)
        OR EXISTS (SELECT 1 FROM collaborators WHERE system_role <> 'USER'
            OR email NOT LIKE '%@workspace.example' OR password NOT LIKE '{bcrypt}%'
            OR crypt('DevFlowDemo-2026!', substring(password from 9)) = substring(password from 9))
        OR (SELECT count(*) FROM project_memberships WHERE collaborator_id=visitor AND status='ACTIVE') <> 3
        OR EXISTS (SELECT 1 FROM project_memberships m JOIN projects p ON p.id=m.project_id
            WHERE m.collaborator_id=visitor AND p.name='Platform Sandbox')
        OR (SELECT count(DISTINCT status) FROM tasks) <> 4
        OR (SELECT count(DISTINCT priority) FROM tasks) <> 3
        OR NOT EXISTS (SELECT 1 FROM tasks WHERE due_date<CURRENT_DATE AND status<>'COMPLETED')
        OR NOT EXISTS (SELECT 1 FROM tasks WHERE planned_start_date IS NULL AND due_date IS NULL)
        OR NOT EXISTS (SELECT 1 FROM tasks WHERE project_id IS NULL AND assignee_id=visitor)
        OR NOT EXISTS (SELECT 1 FROM tasks WHERE total_time_seconds>0)
        OR EXISTS (SELECT 1 FROM projects p WHERE NOT EXISTS (SELECT 1 FROM project_memberships m
            WHERE m.project_id=p.id AND m.collaborator_id=p.manager_id AND m.status='ACTIVE' AND m.role IN ('OWNER','MANAGER')))
    THEN RAISE EXCEPTION 'Unexpected public fixture state'; END IF;
END $$;
SQL

  "${psql_cmd[@]}" -d "$db" -f "$root/database/public_demo_resource_guards.sql" >/dev/null

  # Distinct unprivileged application login per database. Secrets are generated
  # only inside this disposable runner, never printed, committed or retained.
  secret="$(openssl rand -hex 32)"
  role="devflow_public_app_$slot"
  "${psql_cmd[@]}" -d postgres -v role="$role" -v secret="$secret" -v db="$db" <<'SQL'
CREATE ROLE :"role" LOGIN PASSWORD :'secret' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
REVOKE ALL ON DATABASE :"db" FROM PUBLIC;
GRANT CONNECT ON DATABASE :"db" TO :"role";
ALTER ROLE :"role" CONNECTION LIMIT 8;
ALTER ROLE :"role" IN DATABASE :"db" SET statement_timeout = '10s';
ALTER ROLE :"role" IN DATABASE :"db" SET lock_timeout = '3s';
ALTER ROLE :"role" IN DATABASE :"db" SET idle_in_transaction_session_timeout = '15s';
ALTER ROLE :"role" IN DATABASE :"db" SET temp_file_limit = '16MB';
SQL
  "${psql_cmd[@]}" -d "$db" -v role="$role" <<'SQL'
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO :"role";
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO :"role";
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO :"role";
SQL
  printf '%s' "$secret" > "$tmp/$slot"
  # A separate maintenance identity receives only the permissions needed to
  # restore this slot. The marker is never accessible to the application role.
  reset_secret="$(openssl rand -hex 32)"
  reset_role="devflow_public_reset_$slot"
  "${psql_cmd[@]}" -d postgres -v role="$reset_role" -v secret="$reset_secret" -v db="$db" <<'SQL'
CREATE ROLE :"role" LOGIN PASSWORD :'secret' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT CONNECT ON DATABASE :"db" TO :"role";
ALTER ROLE :"role" CONNECTION LIMIT 2;
ALTER ROLE :"role" IN DATABASE :"db" SET statement_timeout = '30s';
ALTER ROLE :"role" IN DATABASE :"db" SET lock_timeout = '5s';
ALTER ROLE :"role" IN DATABASE :"db" SET idle_in_transaction_session_timeout = '30s';
ALTER ROLE :"role" IN DATABASE :"db" SET temp_file_limit = '16MB';
SQL
  "${psql_cmd[@]}" -d "$db" -v role="$reset_role" <<'SQL'
GRANT USAGE ON SCHEMA public, devflow_demo_control TO :"role";
GRANT SELECT ON devflow_demo_control.slot_identity TO :"role";
GRANT SELECT, INSERT, TRUNCATE ON public.collaborators, public.projects, public.tasks,
    public.internal_programs, public.documents, public.attachments, public.project_memberships,
    public.attachment_cleanup_queue TO :"role";
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO :"role";
SQL
  printf '%s' "$reset_secret" > "$tmp/reset-$slot"
  "${psql_cmd[@]}" -d "$db" -At -c 'SELECT marker FROM devflow_demo_control.slot_identity' > "$tmp/marker-$slot"
done

# Check both application identities against both database grants; administrator
# access is intentionally not used for these assertions.
for slot in a b; do
  db="devflow_public_demo_$slot"
  role="devflow_public_app_$slot"
  other=b; [[ "$slot" == b ]] && other=a
  export_slot_password="$(cat "$tmp/$slot")"
  result="$(PGPASSWORD="$export_slot_password" "${psql_cmd[@]}" -U "$role" -d "$db" -At -c 'SELECT current_database()')"
  [[ "$result" == "$db" ]]
  if PGPASSWORD="$export_slot_password" "${psql_cmd[@]}" -U "$role" -d "devflow_public_demo_$other" -c 'SELECT current_database()' >"$tmp/denied.log" 2>&1; then
    echo "Cross-slot connection unexpectedly permitted" >&2; exit 1
  fi
  grep -qi 'permission denied for database' "$tmp/denied.log"
  if PGPASSWORD="$export_slot_password" "${psql_cmd[@]}" -U "$role" -d "$db" -c 'CREATE TABLE public.forbidden_ddl (id integer)' >"$tmp/ddl.log" 2>&1; then
    echo "Application role unexpectedly has schema DDL privileges" >&2; exit 1
  fi
  grep -qi 'permission denied for schema' "$tmp/ddl.log"
  PGPASSWORD="$export_slot_password" "${psql_cmd[@]}" -U "$role" -d "$db" -v canary="slot-$slot-only" <<'SQL'
UPDATE tasks SET description=:'canary' WHERE title='Review release checklist';
SQL
done

for slot in a b; do
  result="$(PGPASSWORD="$(cat "$tmp/$slot")" "${psql_cmd[@]}" -U "devflow_public_app_$slot" -d "devflow_public_demo_$slot" -At -c "SELECT description FROM tasks WHERE title='Review release checklist'")"
  [[ "$result" == "slot-$slot-only" ]]
done
echo "Public demo seed, refusal, fixture integrity, database grants and independent writes passed."

# Exercise storage constraints with real, unprivileged application connections.
(
  export DEVFLOW_TEST_SLOT_A_PASSWORD="$(cat "$tmp/a")"
  export DEVFLOW_TEST_SLOT_B_PASSWORD="$(cat "$tmp/b")"
  python3 "$root/scripts/test-public-demo-resource-guards.py"
)


# Browser job reuses the same guarded provisioning and grants, but not the
# Maven integration tests. Secrets stay in this subprocess and never in artifacts.
if [[ "${1:-}" == "--browser" ]]; then
  (
    cd "$root"
    export SPRING_PROFILES_ACTIVE=demo-validation
    export DEVFLOW_DEMO_ENABLED=true DEVFLOW_DEMO_HTTP_ENABLED=true
    export DEVFLOW_DEMO_SLOT_A_URL=jdbc:postgresql://127.0.0.1:5432/devflow_public_demo_a
    export DEVFLOW_DEMO_SLOT_B_URL=jdbc:postgresql://127.0.0.1:5432/devflow_public_demo_b
    export DEVFLOW_DEMO_SLOT_A_APP_PASSWORD="$(cat "$tmp/a")"
    export DEVFLOW_DEMO_SLOT_B_APP_PASSWORD="$(cat "$tmp/b")"
    export DEVFLOW_DEMO_SLOT_A_RESET_PASSWORD="$(cat "$tmp/reset-a")"
    export DEVFLOW_DEMO_SLOT_B_RESET_PASSWORD="$(cat "$tmp/reset-b")"
    export DEVFLOW_DEMO_SLOT_A_MARKER="$(cat "$tmp/marker-a")"
    export DEVFLOW_DEMO_SLOT_B_MARKER="$(cat "$tmp/marker-b")"
    export DEVFLOW_DEMO_JWT_SECRET="$(openssl rand -base64 32)"
    export DEVFLOW_DEMO_UNUSED_NORMAL_JWT_SECRET="$(openssl rand -base64 32)"
    export OBJECT_STORAGE_LOCAL_ROOT_DIRECTORY="$RUNNER_TEMP/demo-browser-storage"
    export APP_DEMO_RESET_INTERVAL_MS=1000
    export VITE_DEMO_MODE=true
    export VITE_API_BASE_URL=
    export QA_OUTPUT="$RUNNER_TEMP/demo-qa-report"
    export AXE_SCRIPT="$RUNNER_TEMP/browser-qa/node_modules/axe-core/axe.min.js"
    mkdir -p "$QA_OUTPUT"
    (cd frontend && npm run build)
    java -jar backend/target/devflow-hub.jar > "$tmp/demo-api.log" 2>&1 &
    api_pid=$!
    (cd frontend && exec node node_modules/vite/bin/vite.js preview --host 127.0.0.1 --port 4174 --strictPort) > "$tmp/demo-web.log" 2>&1 &
    web_pid=$!
    trap 'kill "$api_pid" "$web_pid" 2>/dev/null || true; wait "$api_pid" "$web_pid" 2>/dev/null || true' EXIT
    ready=false
    for i in {1..90}; do
      if ! kill -0 "$api_pid" "$web_pid" 2>/dev/null; then
        echo "Demo backend or frontend process stopped during startup." >&2
        exit 1
      fi
      if [[ "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:4174/api/projects || true)" == 401 ]] &&
        grep -q 'Demo slot A restored and ready' "$tmp/demo-api.log" &&
        grep -q 'Demo slot B restored and ready' "$tmp/demo-api.log"; then
        ready=true
        break
      fi
      sleep 2
    done
    if [[ "$ready" != true ]]; then
      echo "Demo profile did not become ready; inspect startup configuration and slot restoration." >&2
      exit 1
    fi
    python scripts/demo-browser-qa.py
  )
  exit 0
fi
if [[ $# -ne 0 ]]; then
  echo "Unsupported fixture test mode." >&2
  exit 1
fi

# Exercise the internal Java router against these same real PostgreSQL roles.
# Credentials remain scoped to this process; never print them.
(
  cd "$root/backend"
  export DEVFLOW_TEST_PUBLIC_DEMO=true
  export DEVFLOW_TEST_SLOT_A_PASSWORD="$(cat "$tmp/a")"
  export DEVFLOW_TEST_SLOT_B_PASSWORD="$(cat "$tmp/b")"
  bash ./mvnw --batch-mode -Dtest=DemoPostgresRoutingTest,DemoSpringRoutingTest,DemoSessionAccessTest test

  # Reset tests intentionally run last because they restore the fixture.
  export DEVFLOW_TEST_SLOT_A_RESET_PASSWORD="$(cat "$tmp/reset-a")"
  export DEVFLOW_TEST_SLOT_B_RESET_PASSWORD="$(cat "$tmp/reset-b")"
  export DEVFLOW_TEST_SLOT_A_MARKER="$(cat "$tmp/marker-a")"
  export DEVFLOW_TEST_SLOT_B_MARKER="$(cat "$tmp/marker-b")"
  bash ./mvnw --batch-mode -Dtest=DemoSlotResetTest test
  bash ./mvnw --batch-mode -Dtest=DemoRuntimeProfileTest test
  # Re-check protected counters after multiple transactional resets.
  python3 "$root/scripts/test-public-demo-resource-guards.py"
)

