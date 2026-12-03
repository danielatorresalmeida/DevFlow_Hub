#!/usr/bin/env python3
"""Read-only, host-local checks for the dedicated DevFlow demo. No visitor allocation."""
import argparse
import json
import os
import re
from pathlib import Path
import ssl
import subprocess
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request

PROJECT = "devflow-demo-staging"
REMINDER_SECONDS = 3600


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def opener(context=None):
    handlers = [urllib.request.ProxyHandler({}), NoRedirect()]
    if context is not None:
        handlers.append(urllib.request.HTTPSHandler(context=context))
    return urllib.request.build_opener(*handlers)


def docker(*args):
    return subprocess.run(["docker", *args], check=True, capture_output=True,
                          text=True, timeout=5).stdout.strip()


def check_service(service):
    try:
        ids = docker("ps", "-a", "--filter", f"label=com.docker.compose.project={PROJECT}",
                     "--filter", f"label=com.docker.compose.service={service}",
                     "--format", "{{.ID}}").splitlines()
        if len(ids) != 1:
            return f"{service}: expected exactly one container"
        status = docker("inspect", "--format",
                        "{{.State.Status}}|{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}",
                        ids[0])
        if status != ("running|healthy" if service == "db" else "running|none"):
            return f"{service}: container stopped or health check not ready"
    except (OSError, subprocess.SubprocessError):
        return f"{service}: Docker inspection unavailable"
    return None


def probe(client, url, expected, api=False):
    try:
        try:
            response = client.open(urllib.request.Request(url), timeout=5)
        except urllib.error.HTTPError as error:
            response = error
        with response:
            if response.code not in expected:
                return False
            if api and response.headers.get_all("Cache-Control", []) != ["no-store"]:
                return False
            return True
    except (OSError, ValueError, urllib.error.URLError):
        return False


def check_endpoint(mode, ca_file, closed):
    try:
        context = ssl.create_default_context(cafile=ca_file) if mode == "https" else None
        client = opener(context)
    except (OSError, ValueError):
        return ["https: CA configuration unavailable"]
    base = "https://localhost:8443" if mode == "https" else "http://127.0.0.1:8081"
    issues = []
    if not probe(client, base + "/login", {200}):
        issues.append("frontend: local HTTP/TLS probe failed")
    if not probe(client, base + "/api/projects", {401, 403} if closed else {401}, api=True):
        issues.append("api: unauthenticated access or cache policy check failed")
    return issues


def check_host(pgdata_mount=None):
    issues = []
    if pgdata_mount and not os.path.ismount(pgdata_mount):
        issues.append("storage: dedicated PostgreSQL filesystem not mounted")
    targets = [("/", "root", 80)]
    if pgdata_mount and os.path.ismount(pgdata_mount):
        targets.append((pgdata_mount, "postgresql", 70))
    for path, name, threshold in targets:
        try:
            s = os.statvfs(path)
            if not s.f_blocks or 100 * (s.f_blocks - s.f_bavail) / s.f_blocks >= threshold:
                issues.append(f"storage: {name} block usage warning")
            if s.f_files and 100 * (s.f_files - s.f_favail) / s.f_files >= 80:
                issues.append(f"storage: {name} inode usage warning")
        except OSError:
            issues.append(f"storage: {name} check unavailable")
    try:
        available = next(int(line.split()[1]) for line in Path("/proc/meminfo").read_text().splitlines()
                         if line.startswith("MemAvailable:"))
        if available < 512 * 1024:
            issues.append("memory: less than 512 MiB available")
    except (OSError, StopIteration, ValueError, IndexError):
        issues.append("memory: availability check unavailable")
    return issues


def notification(issues, previous, now):
    if issues == previous.get("issues", []):
        if not issues or now - previous.get("sent_at", 0) < REMINDER_SECONDS:
            return None
    return {"project": PROJECT, "status": "degraded" if issues else "recovered",
            "checks": issues}


def webhook_payload(event, webhook_format):
    if webhook_format == "generic":
        return event
    if webhook_format != "discord":
        raise ValueError("Unsupported webhook format")
    status = event["status"]
    if status not in {"degraded", "recovered", "test"}:
        raise ValueError("Unsupported alert status")
    title = {"degraded": "🔴 Service degraded", "recovered": "🟢 Service recovered",
             "test": "🔵 Test notification"}[status]
    details = "\n".join("- " + issue for issue in event["checks"])
    content = f"**DevFlow Hub — {PROJECT}**\n{title}\n{details or 'No issues reported.'}"
    return {"content": content[:1900], "allowed_mentions": {"parse": []}}


def send_webhook(url, event, webhook_format="generic"):
    parts = urllib.parse.urlsplit(url)
    if parts.scheme != "https" or not parts.hostname or parts.username or parts.password or parts.fragment:
        raise ValueError("Webhook must be an HTTPS URL without userinfo or fragment")
    if webhook_format == "discord":
        if (parts.netloc != "discord.com" or parts.query
                or not re.fullmatch(r"/api(?:/v[0-9]+)?/webhooks/[0-9]+/[A-Za-z0-9_-]+", parts.path)):
            raise ValueError("Expected a Discord webhook URL")
        url = urllib.parse.urlunsplit(parts._replace(query="wait=true"))
    request = urllib.request.Request(url, data=json.dumps(webhook_payload(event, webhook_format)).encode("utf-8"),
                                     headers={"Content-Type": "application/json",
                                              "User-Agent": "DevFlowHubMonitor/1.0"}, method="POST")
    with opener(ssl.create_default_context()).open(request, timeout=8) as response:
        if not 200 <= response.code < 300:
            raise OSError("Webhook rejected")


def notify(issues, webhook_file, state_dir, now=None, webhook_format="generic"):
    now = int(time.time()) if now is None else now
    directory = Path(state_dir)
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    if directory.is_symlink() or directory.stat().st_uid != os.geteuid() or directory.stat().st_mode & 0o077:
        raise ValueError("Notification state directory must be private and owned by the monitor user")
    state_path = directory / "notification.json"
    try:
        previous = json.loads(state_path.read_text())
        if not isinstance(previous, dict) or not isinstance(previous.get("issues"), list) or not isinstance(previous.get("sent_at"), int):
            raise ValueError("Invalid notification state")
    except FileNotFoundError:
        previous = {}
    event = notification(issues, previous, now)
    if event is None:
        return
    path = Path(webhook_file)
    if path.is_symlink() or path.stat().st_uid != os.geteuid() or path.stat().st_mode & 0o077:
        raise ValueError("Webhook file must not be group/world accessible")
    send_webhook(path.read_text().strip(), event, webhook_format)
    with tempfile.NamedTemporaryFile(mode="w", dir=directory, delete=False) as handle:
        temp = Path(handle.name)
        json.dump({"issues": issues, "sent_at": now}, handle)
    try:
        os.replace(temp, state_path)
    finally:
        temp.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--mode", choices=["http", "https"], default="http")
    parser.add_argument("--ca-file", help="Trusted local CA for the private HTTPS rehearsal")
    parser.add_argument("--closed", action="store_true", help="Expect the default-closed API")
    parser.add_argument("--check-host", action="store_true")
    parser.add_argument("--pgdata-mount", help="Expected dedicated mount, only with --check-host")
    parser.add_argument("--webhook-file", help="Optional root-owned mode 0600 HTTPS webhook URL")
    parser.add_argument("--state-dir", help="Private notification state directory")
    parser.add_argument("--webhook-format", choices=["generic", "discord"], default="generic")
    args = parser.parse_args()
    if args.mode == "https" and not args.ca_file:
        parser.error("--mode https requires --ca-file")
    if bool(args.webhook_file) != bool(args.state_dir):
        parser.error("--webhook-file and --state-dir must be supplied together")
    if args.pgdata_mount and not args.check_host:
        parser.error("--pgdata-mount requires --check-host")
    services = ["db", "backend", "web"] + (["caddy"] if args.mode == "https" else [])
    issues = [issue for service in services if (issue := check_service(service))]
    issues.extend(check_endpoint(args.mode, args.ca_file, args.closed))
    if args.check_host:
        issues.extend(check_host(args.pgdata_mount))
    issues = sorted(set(issues))
    print(json.dumps({"project": PROJECT, "status": "degraded" if issues else "healthy", "checks": issues}), flush=True)
    if args.webhook_file:
        try:
            notify(issues, args.webhook_file, args.state_dir, webhook_format=args.webhook_format)
        except (OSError, ValueError, TypeError, urllib.error.URLError):
            # Never include URL, certificate contents, response bodies or credentials in logs.
            print("External alert delivery or state update failed.", flush=True)
            return 2
    return 1 if issues else 0


if __name__ == "__main__":
    raise SystemExit(main())
