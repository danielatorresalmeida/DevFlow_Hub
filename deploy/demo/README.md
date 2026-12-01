# DevFlow Hub — private deployment rehearsal

**Not a public release.** This configuration is an opt-in Linux/Docker Compose staging candidate for a dedicated disposable PostgreSQL cluster. It does not modify the ordinary application, DNS or existing databases. Do not bind the proxy to a public interface or expose it through a public TLS proxy until the remaining release gates are approved.

## Architecture and budgets

The React build is served by an unprivileged Nginx process. Only 127.0.0.1:8081 is published; the backend and database have no host port mappings. The two internal container networks separate the web proxy from the database. Only the web service also joins a host-reachable ingress bridge; its host port is explicitly bound to 127.0.0.1. The backend and PostgreSQL have no published ports. The backend runs with the distinct `demo-hosted` profile, validates both slot markers and required record/byte guard objects at startup, and uses the existing session/reset security path. Guest HTTP allocation is off unless separately opted in. The validation profile retains its original loopback restrictions.

Initial container budgets: PostgreSQL 768 MiB / 1 CPU / 100 processes, backend 1024 MiB / 1 CPU / 128 processes, web 128 MiB / 0.25 CPU / 32 processes. The backend and web use read-only root filesystems, bounded tmpfs, no Linux capabilities and no privilege escalation. PostgreSQL uses a dedicated persistent named volume, 30 connections, role-specific timeouts and temporary-file limits, and bounded container logs. The 256 MiB WAL target is a soft checkpoint target, **not** a physical disk limit. A host filesystem/volume quota, free-space monitoring, and WAL/log growth response are mandatory before exposure. The images use major/stable tags for this rehearsal; pin reviewed digests for a release.

The Nginx API allows 32 KiB request bodies, caps header/body/connection timings, and limits requests and concurrency by the immediate peer IP. No forwarded client identity is trusted. A future host TLS proxy would make the inner rate limit see a shared peer; review the outer per-client/global rate policy before use. No real client secrets are included in source or logs. No TLS certificate is provisioned in this rehearsal.

## Rehearsal (only on a dedicated Linux host)

Requires Docker Engine and Compose, OpenSSL and Python 3. Clone the reviewed branch; do not use an existing PostgreSQL volume or an existing secret directory. These commands are reference instructions, not a deployment performed by this repository.

```bash
export DEMO_SECRET_DIR="$HOME/.devflow-demo-staging-secrets"
bash deploy/demo/create-staging-secrets.sh "$DEMO_SECRET_DIR"
docker compose -f deploy/demo/compose.yaml --profile staging config -q
docker compose -f deploy/demo/compose.yaml --profile staging up -d --build
```

The first invocation provisions a fresh dedicated database volume. The provisioning script creates only the two disposable databases and revokes ordinary role access to administrative databases. Distinct app identities have read-only directory/program access and cannot mutate file metadata. Reset identities have limited maintenance grants and protected marker/counter reads. The admin secret is mounted only in the database container. File-backed Compose secrets are readable by the intended container UIDs; the enclosing host directory must be mode 0700, outside the checkout, and not shared or backed up insecurely. Never regenerate credentials against an existing volume.

After confirming the closed API, a private rehearsal may enable the guest endpoint explicitly:

```bash
DEMO_HTTP_ENABLED=true docker compose -f deploy/demo/compose.yaml --profile staging up -d --no-deps --force-recreate backend web
```

Access only through http://127.0.0.1:8081 or an authenticated SSH tunnel; do not open public firewall ports. Use `docker compose -f deploy/demo/compose.yaml --profile staging down` to stop without deleting data. Do **not** use `down -v` on a retained host: the CI job does that only for its disposable volume.

## Release gates

- Pass the real Docker staging job, including closed/default and explicit loopback access, quota verification, body size rejection, two sessions and revocation.
- Test on the chosen VM architecture (ARM64 if Oracle A1), measure CPU/RAM, startup and concurrent visitor load, and validate physical disk/volume quotas and WAL recovery.
- Review single-process ownership and failure/restart tests; no multi-instance deployment.
- Confirm free-tier allocation and billing conditions. No paid resources without explicit approval.
- Decide on the actual hostname and DNS with owner approval; configure the host TLS reverse proxy, firewall (only intended HTTPS and restricted SSH), renewal, trusted-client-rate boundaries and monitoring. `Caddyfile.example` is a non-active reference, not a ready-to-expose configuration.
- Review images and dependencies, secrets and their rotation, private network exposure, operational runbook, and independent PR approval before public activation.
- Publish the portfolio link only after external HTTPS and visitor isolation checks pass.

Normal and demo browser QA remain independent. Run 297 passed the four application jobs and built/started the containers, but the default-closed HTTP probe timed out. The service listing had no published web port. The candidate correction adds the dedicated loopback ingress bridge, checks the exact host mapping and absence of backend/database mappings, bounds readiness probes and prints redacted startup diagnostics on failure. The corrected container execution is pending; the observed missing mapping is a likely cause, not yet a confirmed complete diagnosis. Do not claim a tested deployment from configuration alone.
