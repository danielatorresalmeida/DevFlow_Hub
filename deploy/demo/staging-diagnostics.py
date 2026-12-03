"""Print bounded diagnostics for disposable CI staging, never configuration or secrets."""
import os
from pathlib import Path
import re
import subprocess

if os.environ.get("GITHUB_ACTIONS") != "true":
    raise SystemExit("Diagnostics are restricted to disposable GitHub Actions staging.")

secret_dir = Path(os.environ["DEMO_SECRET_DIR"])
secrets = [p.read_text().strip() for p in secret_dir.iterdir() if p.is_file()]
secrets = sorted((s for s in secrets if s), key=len, reverse=True)

compose = ["docker", "compose", "-f", "deploy/demo/compose.yaml",
           "-f", "deploy/demo/compose.edge-rehearsal.yaml", "--profile", "staging"]

def redact(line):
    for secret in secrets:
        line = line.replace(secret, "[redacted]")
    return re.sub(r"eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+", "[redacted-token]", line)

for service in ("db", "backend", "web", "caddy"):
    print(f"--- {service}: bounded startup diagnostics ---", flush=True)
    try:
        result = subprocess.run(compose + ["logs", "--no-color", "--tail", "100", service],
                                text=True, capture_output=True, timeout=15)
        # Do not dump container environments, request bodies, or full SQL logs.
        for line in result.stdout.splitlines():
            if re.search(r"ERROR|FATAL|WARN|Exception|Caused by:|Started BackendApplication|Tomcat started|restored and ready|ready to accept connections|emerg|crit|Permission denied", line, re.I):
                print(redact(line)[:600])
    except subprocess.TimeoutExpired:
        print("Log inspection timed out.")

# Network addresses only; never inspect container environment or secret mounts.
try:
    result = subprocess.run(["docker", "network", "inspect",
                             "--format", "{{range .Containers}}{{.Name}} {{.IPv4Address}}\\n{{end}}",
                             "devflow-demo-staging_edge"],
                            text=True, capture_output=True, timeout=10)
    if result.returncode == 0:
        print("--- private edge addresses ---")
        print(redact(result.stdout)[:2000])
except subprocess.TimeoutExpired:
    print("Network inspection timed out.")
