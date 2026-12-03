"""Exercise record/byte budgets as the unprivileged application role in CI."""
import os
import subprocess
from concurrent.futures import ThreadPoolExecutor

assert os.environ.get("GITHUB_ACTIONS") == "true"
assert os.environ.get("PGHOST") == "127.0.0.1"
assert os.environ.get("PGDATABASE") == "devflow_demo"

def sql(slot, statement, *, admin=False, succeeds=True):
    env = dict(os.environ)
    role = "postgres" if admin else "devflow_public_app_" + slot
    if not admin:
        env["PGPASSWORD"] = env["DEVFLOW_TEST_SLOT_" + slot.upper() + "_PASSWORD"]
    result = subprocess.run(
        ["psql", "-X", "-At", "-v", "ON_ERROR_STOP=1",
         "-U", role, "-d", "devflow_public_demo_" + slot, "-c", statement],
        capture_output=True, text=True, env=env, timeout=25,
    )
    if succeeds:
        assert result.returncode == 0, "Demo resource SQL assertion failed"
    return result

def count(slot):
    return int(sql(slot, "SELECT count(*) FROM public.tasks").stdout.strip())

def check_counter(slot):
    assert sql(slot, """
        SELECT bool_and(used = CASE table_name
          WHEN 'projects' THEN (SELECT count(*) FROM public.projects)
          WHEN 'tasks' THEN (SELECT count(*) FROM public.tasks)
          WHEN 'documents' THEN (SELECT count(*) FROM public.documents)
          WHEN 'project_memberships' THEN (SELECT count(*) FROM public.project_memberships)
        END) FROM devflow_demo_control.record_budget
    """, admin=True).stdout.strip() == "t"

for slot in ("a", "b"):
    check_counter(slot)
    assert sql(slot, "SHOW statement_timeout").stdout.strip() == "10s"
    assert sql(slot, "SHOW lock_timeout").stdout.strip() == "3s"
    assert sql(slot, "SHOW idle_in_transaction_session_timeout").stdout.strip() == "15s"
    assert sql(slot, "SHOW temp_file_limit").stdout.strip() == "16MB"
    assert sql(slot, "SELECT * FROM devflow_demo_control.record_budget", succeeds=False).returncode != 0
    for table, field in (("projects", "description"), ("tasks", "description"), ("documents", "content")):
        result = sql(slot, f"UPDATE public.{table} SET {field}=repeat('x', 17000) WHERE id=(SELECT min(id) FROM public.{table})", succeeds=False)
        assert result.returncode != 0 and "_budget" in result.stderr
    check_counter(slot)

# Rollback must undo inserts AND their protected counter increments.
baseline = count("a")
other_baseline = count("b")
sql("a", "BEGIN; INSERT INTO public.tasks(title) VALUES ('quota-rollback'); ROLLBACK;")
assert count("a") == baseline
check_counter("a")

# Fill to exactly one remaining task, then attempt two concurrent inserts.
sql("a", f"INSERT INTO public.tasks(title) SELECT 'quota-test-fill' FROM generate_series(1,{99-baseline})")
try:
    def insert(title):
        return sql("a", f"INSERT INTO public.tasks(title) VALUES ('{title}')", succeeds=False)
    with ThreadPoolExecutor(max_workers=2) as pool:
        first = pool.submit(insert, "quota-test-first")
        second = pool.submit(insert, "quota-test-second")
        results = [first.result(), second.result()]
    assert sum(r.returncode == 0 for r in results) == 1
    rejected = next(r for r in results if r.returncode != 0)
    assert "Demo record quota exceeded" in rejected.stderr
    assert count("a") == 100
    assert count("b") == other_baseline
    check_counter("a")
    check_counter("b")
finally:
    sql("a", "DELETE FROM public.tasks WHERE title LIKE 'quota-test-%'")
assert count("a") == baseline
check_counter("a")
check_counter("b")
print("Demo resource guards: byte limits, private counters, rollback, concurrent quota and isolation passed.")
