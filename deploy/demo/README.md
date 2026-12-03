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

## Recorded private AWS rehearsal — 1 December 2026

**Evidence applies to application revision `1f4f3d01978a12c5131c3257f5eb85a07e83221c`, not a public release.** [CI run 303](https://github.com/danielatorresalmeida/DevFlow_Hub/actions/runs/46622820621) passed all five jobs, including the corrected container staging job. The previous missing loopback listener was resolved in the tested configuration.

A dedicated x86-64 EC2 instance (2 vCPU, 4 GiB nominal RAM, 30 GiB nominal storage) running Ubuntu 24.04 LTS, Docker Engine 29.10.1 and Compose 5.8.1 was used for the private rehearsal. No public application ports or DNS changes were made.

| Check | Observed result |
| --- | --- |
| Default-closed application | Frontend HTTP 200; unauthenticated projects and demo allocation HTTP 403 |
| Network bindings | Web bound to 127.0.0.1:8081; no host publication of backend or database |
| Explicit guest mode | Both allocations HTTP 200; staging smoke passed restricted routes, ingress body cap and revocation |
| Private browser access | Owner opened the application over an SSH tunnel and reported completing manual functional checks |
| Concurrent read-only test | Two visitors, 60 requests each to the projects endpoint; 120/120 HTTP 200; both sessions ended with HTTP 204 |
| Read-only latency | Mean 27.3 ms and p95 39.0 ms for each visitor; maxima 48.7 ms and 49.7 ms |
| Container memory after read test | Approximately 389 MiB combined; host available RAM 2.8 GiB; 21 GB free disk before storage reservation |

The latency measurements are local to the VM, not internet-facing response times. Memory measurements are snapshots, not peak values. The test does not establish sustained mixed-write performance. Initial allocation attempts encountered HTTP 429; readiness and both slot availability must be confirmed before retrying. Do not bypass ingress or application admission limits.

### Host-specific storage safety

A preallocated 2 GiB file-backed ext4 filesystem was created on the existing disk and mounted at `/mnt/devflow-pgdata`. With all staging containers stopped, the existing named volume's contents were copied with ownership, permissions and attributes preserved. An rsync checksum comparison returned no differences. The original directory was retained under the bind mount; it is not a current backup after subsequent writes. The existing named volume is mapped to the dedicated filesystem via a persistent bind mount.

The Docker service on this dedicated staging host has systemd mount dependencies and pre-start checks for both mounts and their directory identity. After a VM reboot, the filesystem and bind mount returned automatically; Docker started. With all containers stopped, masking the bind mount prevented Docker from starting. Restoring the mount and clearing the systemd start-rate failure with `systemctl reset-failed docker.service docker.socket` allowed Docker and the staging application to recover. PostgreSQL was healthy and reported the dedicated 2 GiB filesystem.

A host-local systemd timer checks filesystem usage, inode usage, the expected filesystem identity and the bind mapping approximately every minute. Warning/critical thresholds are 70%/85% for PostgreSQL filesystem blocks, 80%/90% for root filesystem blocks and 80%/90% for inode usage. An actual controlled shutdown was triggered by injecting a synthetic critical condition into a temporary copy of the monitor: web, backend and database stopped in that order; subsequent health checks reported root 34%, PostgreSQL 4%, root inodes 4%, PostgreSQL inodes 2%, and the expected mapping. This was not an actual disk-full or WAL exhaustion test. The timer logs locally; external alert delivery is not configured. These host-specific changes were made outside this repository; cloning the repository alone does not install them.

For manual recovery on this host, first resolve the critical condition, verify both mounts and their directory identity, and run the installed monitor with `--check-only`. Clear systemd failed state if needed, start Docker only once the storage checks pass, and start Compose with guest HTTP disabled. Check PostgreSQL health and verify the closed API before explicitly enabling guest allocation again. Never remove the retained volume with `down -v`. The timer does not restart stopped containers. Check free space and logs before reopening the demo.

### Outstanding release gates

The rehearsal establishes a functional private deployment and tested host storage protections. It does not establish safe public operation. Before exposing the application, review host configuration and reproducibility, actual WAL/disk pressure recovery, monitoring and alert delivery, image digests/dependency reviews, rate limiting through the outer TLS proxy, billing and credit expiry, and independent PR approval. Obtain explicit owner approval for hostname/DNS and any paid resources; verify public HTTPS and visitor isolation before linking the portfolio. No release or merge is implied by these results.


## Private TLS edge rehearsal — candidate, 3 December 2026

The optional `compose.edge-rehearsal.yaml` overlay is not a public release configuration. It replaces the direct web port with a Caddy listener published only as 127.0.0.1:8443, using an ephemeral local CA for localhost. It requires a Compose version supporting !reset and !override; the dedicated 172.30.250.0/29 edge subnet must not overlap any existing network. Caddy is the only trusted proxy (172.30.250.2) on that network; the ordinary staging configuration does not trust forwarded addresses. Caddy replaces X-DevFlow-Client-IP with its immediate peer address; Nginx accepts that header only from the fixed proxy, denies direct or missing/invalid identity requests, and strips the header before forwarding to Java. Do not attach other services to the edge network, trust an entire private network, or put a CDN/load balancer in front without revisiting the trust boundary.

Initial Nginx aggregate limits are 20 API requests/second (burst 40), 12 allocation requests/minute (burst 4), and 24 concurrent API requests, alongside the existing per-IP limits of 10 API requests/second, 2 allocations/minute, and 12 concurrent requests. These are conservative candidate values, not demonstrated public capacity. The global allocation limit remains separate from the server-side allocation budget and does not guarantee session availability. The TLS edge also bounds header size and read/write/idle timeouts. Its private CA is never installed in a system trust store. The CI staging job now attempts a verified TLS connection using only the exported public root certificate, checks spoof resistance with varying untrusted headers, tests a second real client and denies direct access to Nginx. These new checks require a successful workflow run before being considered verified. The standard staging profile remains available without the overlay.

A public edge still requires an explicitly approved hostname, firewall and billing review, a persistent protected certificate store, an externally verified address-preservation policy (including any IPv6/CDN changes), a load test of aggregate limits, monitoring and independent approval. The previous host Caddyfile example is illustrative only and must not be activated as-is. Do not expose this private overlay, replace the current AWS rehearsal, or open a public port based on this documentation alone.

### Network allocation correction — 3 December 2026

[Run 314](https://github.com/danielatorresalmeida/DevFlow_Hub/actions/runs/47079717622) passed backend, frontend, PostgreSQL, browser QA and the ordinary staging smoke, but failed to start Caddy with Docker reporting `Address already in use`. The likely cause was dynamic allocation of the proxy's intended static address to the web container. The edge network now uses gateway 172.30.250.1 and a separate dynamic allocation range, 172.30.250.4/30, leaving 172.30.250.2 exclusively available for the configured static proxy. CI checks the actual addresses and captures bounded network and Caddy diagnostics on failure. TLS and client identity tests remain mandatory and are not yet verified by this correction. No server, DNS or public listener changes were made.

### Private TLS verification — 3 December 2026

Run 318 confirmed that Caddy and Nginx start with distinct addresses but failed during CA export/readiness. The revised CI reads only the public CA certificate through docker compose exec from the running container's tmpfs, validates it with OpenSSL, and reports readiness. [Run 319](https://github.com/danielatorresalmeida/DevFlow_Hub/actions/runs/47082686838), commit `6a739d8`, passed all five jobs: private TLS readiness HTTP 200 on the first attempt, 13 requests limited in the forged-header burst test, second client HTTP 401, and direct peer rejection. These are private CI results, not public AWS verification.

## Operational monitoring — candidate

The standard-library Python monitor `deploy/demo/monitor.py` performs read-only checks of the named Compose project, container state, PostgreSQL health, login and unauthenticated API status, and the API no-store policy. It never allocates a visitor session, reads database contents, restarts services or changes Docker configuration. It does not prove that both visitor slots are ready. Optional host checks report available memory below 512 MiB, root block usage at 80%, dedicated PostgreSQL block usage at 70%, inode usage at 80%, and absence of the expected dedicated mount. These are initial warning thresholds, not a new storage-enforcement mechanism. Keep the existing host fail-closed storage monitor and mount guards unchanged.

Run manually first in the existing dedicated host's verified working configuration:

```bash
python3 deploy/demo/monitor.py --check-host --pgdata-mount /mnt/devflow-pgdata
# Add --closed when guest allocation is intentionally disabled.
# Only for the private TLS overlay, with its exported public CA:
# python3 deploy/demo/monitor.py --mode https --ca-file /path/to/verified-public-root.crt
```

Exit codes: 0 healthy; 1 degraded; 2 notification/configuration failure. Output contains check names/status only, not response bodies, credentials or URLs. HTTPS probes validate the configured CA, never bypass validation, never follow redirects and never use environment proxies.

The optional service/timer examples target the documented AWS mount and the ordinary HTTP rehearsal. They are inactive examples: after review, copy the monitor into a root-owned, non-user-writable /opt/devflow-demo-monitor directory and install the units under /etc/systemd/system without the .example suffix. Review the command for the actual host mode before enabling. The timer checks every two minutes; the service deliberately needs Docker inspection access, which is privileged. Do not grant the Docker socket to public containers or untrusted users. Use systemctl daemon-reload, manually start the monitor service, check its journal, then enable the timer only if the result is correct. The service has no automatic restart or shutdown actions. It complements, not replaces, the existing storage safety timer.

Optional external alert delivery accepts a private, operator-owned 0600 file containing a compatible HTTPS webhook URL and a private persistent state directory. Add `--webhook-file /etc/devflow-demo-monitor/webhook.url --state-dir /var/lib/devflow-demo-monitor` to the reviewed ExecStart command in a systemd override. The default `--webhook-format generic` sends JSON with project, status (degraded/recovered) and checks. For an operator-owned private Discord channel, opt in with `--webhook-format discord` alongside the existing webhook-file and state-dir options. Copy the standard HTTPS discord.com webhook URL without query parameters into the private secret file, never into shell history, Git, chat, logs or a systemd command line. The adapter sends bounded message content, disables all mentions and requests confirmed message creation (`wait=true`). It rejects non-Discord destinations in Discord mode. Verify a real delivery before enabling alerts; no external endpoint is needed for CI. No account or endpoint is configured by default. It sends a change notification, recovery after a notified failure, and an hourly reminder while the same degradation persists. Failed delivery is logged without exposing the URL and retried on a subsequent timer invocation. No initial healthy notification is sent. Test delivery with a controlled outage on a disposable deployment, never by stopping the existing AWS services just to test alerts. Local monitoring cannot report a complete host/network outage; independent external uptime monitoring remains a separate release gate. No paid service is authorised by these examples.

CI adds unit tests with mocked alert delivery and a real private Docker outage/recovery check by stopping and restarting only the disposable CI web container. The new monitor and alert behaviour remain candidates until this revision's validation passes; real external alert delivery and installation on AWS are not yet verified.

### AWS operational monitor installation — 3 December 2026

The owner reported a successful private host deployment of `c5e9df1`: existing PostgreSQL and backend containers retained, web rebuilt, closed API HTTP 403 with exactly one Cache-Control: no-store header, both slots restored, monitor healthy, and both storage and operational timers active. SSM access was recovered and the temporary EC2 Instance Connect ingress rule removed. The Discord adapter is a new candidate and has not yet been deployed or verified against a real endpoint. No public activation or DNS changes are authorised.

### AWS Discord alerts and private TLS verification — 3 December 2026

The owner reported successful installation of the Discord adapter from `87dc732a542e2f9fcb6eb64458a51b82c8a0cb22` ([CI run 327](https://github.com/danielatorresalmeida/DevFlow_Hub/actions/runs/47096173734)). The webhook is root-owned, mode 0600, outside the checkout; its URL is not recorded here. A real test message reached the private Discord channel. A synthetic notification-state test using a separate temporary directory delivered degradation, hourly reminder and recovery messages, suppressing the duplicate event. This tested real delivery with simulated conditions, not an actual AWS container outage. The operational timer remains enabled in closed HTTP mode, with Discord notifications configured.

[CI run 329](https://github.com/danielatorresalmeida/DevFlow_Hub/actions/runs/47098175215) passed all five jobs at `bbd898ef4f295f2a43424fe93b8589387153eec5`. The owner reported rebuilding only the web image on AWS and confirming HTTP 403 with exactly one each of X-Content-Type-Options: nosniff, X-Frame-Options: DENY and Cache-Control: no-store; the operational monitor was healthy.

The temporary private TLS rehearsal at that revision completed successfully on the AWS host. Docker Compose started web and Caddy on the isolated edge; the proxy was at its reserved address and only localhost:8443 was published. The public ephemeral CA certificate was exported and used to validate HTTPS login (200). The closed-mode HTTPS monitor reported healthy. The forged-address burst produced 13 rate-limited requests; a second client received HTTP 403 as expected in closed mode, and direct access to the inner Nginx login was rejected with HTTP 403. Both the test and restoration returned exit code 0. The ordinary private HTTP configuration was restored and its monitor reported healthy. Earlier heredoc-based attempts ended before all checks ran; using a saved shell script with stdin disconnected resolved the execution symptom. This is a private closed-mode test, not a public TLS certificate, public guest-capacity test or authorisation to open ports. Independent host-outage alerting, public hostname/TLS and billing review remain outstanding. No public ports, DNS, credentials or retained database volume were changed.
