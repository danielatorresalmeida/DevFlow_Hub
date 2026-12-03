#!/usr/bin/env bash
# Executed only by the official PostgreSQL image on an EMPTY dedicated volume.
# Do not run this against a regular database cluster.
(
set -euo pipefail
umask 077
[[ "${POSTGRES_DB:-}" == postgres && "${POSTGRES_USER:-}" == postgres ]]
psql_cmd=(psql -X -v ON_ERROR_STOP=1 -U postgres)

# No demo identity may connect to administrative/default databases.
"${psql_cmd[@]}" -d postgres <<'SQL'
REVOKE CONNECT, TEMPORARY ON DATABASE postgres FROM PUBLIC;
REVOKE CONNECT, TEMPORARY ON DATABASE template1 FROM PUBLIC;
SQL

for slot in a b; do
  db="devflow_public_demo_$slot"
  app="devflow_public_app_$slot"
  reset="devflow_public_reset_$slot"
  export DEMO_APP_PASSWORD="$(cat "/run/secrets/app.demo.slot-$slot.app-password")"
  export DEMO_RESET_PASSWORD="$(cat "/run/secrets/app.demo.slot-$slot.reset-password")"
  export DEMO_SLOT_MARKER="$(cat "/run/secrets/app.demo.slot-$slot.marker")"
  [[ "$DEMO_APP_PASSWORD" =~ ^[0-9a-f]{64}$ && "$DEMO_RESET_PASSWORD" =~ ^[0-9a-f]{64}$ ]]
  [[ "$DEMO_SLOT_MARKER" =~ ^[0-9a-f-]{36}$ ]]
  createdb -U postgres "$db"
  "${psql_cmd[@]}" -d "$db" -f /opt/devflow/database/devflow_hub.sql >/dev/null
  "${psql_cmd[@]}" -d "$db" -f /opt/devflow/database/public_demo_seed.sql >/dev/null
  "${psql_cmd[@]}" -d "$db" -f /opt/devflow/database/public_demo_resource_guards.sql >/dev/null
  "${psql_cmd[@]}" -d postgres -v db="$db" -v app="$app" -v reset="$reset" <<'SQL'
\getenv app_password DEMO_APP_PASSWORD
\getenv reset_password DEMO_RESET_PASSWORD
CREATE ROLE :"app" LOGIN PASSWORD :'app_password' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 8;
CREATE ROLE :"reset" LOGIN PASSWORD :'reset_password' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 2;
REVOKE ALL ON DATABASE :"db" FROM PUBLIC;
GRANT CONNECT ON DATABASE :"db" TO :"app", :"reset";
ALTER ROLE :"app" IN DATABASE :"db" SET statement_timeout = '10s';
ALTER ROLE :"app" IN DATABASE :"db" SET lock_timeout = '3s';
ALTER ROLE :"app" IN DATABASE :"db" SET idle_in_transaction_session_timeout = '15s';
ALTER ROLE :"app" IN DATABASE :"db" SET temp_file_limit = '16MB';
ALTER ROLE :"reset" IN DATABASE :"db" SET statement_timeout = '30s';
ALTER ROLE :"reset" IN DATABASE :"db" SET lock_timeout = '5s';
ALTER ROLE :"reset" IN DATABASE :"db" SET idle_in_transaction_session_timeout = '30s';
ALTER ROLE :"reset" IN DATABASE :"db" SET temp_file_limit = '16MB';
SQL
  "${psql_cmd[@]}" -d "$db" -v app="$app" -v reset="$reset" <<'SQL'
\getenv marker DEMO_SLOT_MARKER
UPDATE devflow_demo_control.slot_identity SET marker=:'marker'::uuid WHERE singleton;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO :"app", :"reset";
GRANT SELECT ON ALL TABLES IN SCHEMA public TO :"app";
GRANT INSERT, UPDATE, DELETE ON public.projects, public.tasks, public.documents, public.project_memberships TO :"app";
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO :"app";
GRANT USAGE ON SCHEMA devflow_demo_control TO :"reset";
GRANT SELECT ON devflow_demo_control.slot_identity, devflow_demo_control.record_budget TO :"reset";
GRANT SELECT, INSERT, TRUNCATE ON public.collaborators, public.projects, public.tasks,
    public.internal_programs, public.documents, public.attachments, public.project_memberships,
    public.attachment_cleanup_queue TO :"reset";
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO :"reset";
SQL
  unset DEMO_APP_PASSWORD DEMO_RESET_PASSWORD DEMO_SLOT_MARKER
done
echo "Dedicated demo slots provisioned with resource guards."
)
