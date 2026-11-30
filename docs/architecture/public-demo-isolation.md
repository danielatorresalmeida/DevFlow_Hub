# Public demo: isolation audit and architecture decision

Status: local opt-in demo implemented; real visitor browser QA added and pending CI. No hosted deployment.
Baseline: workspace candidate `8902571817585377056e7e8e3d266c72f0304fd3`, [validation run 198](https://github.com/danielatorresalmeida/DevFlow_Hub/actions/runs/46496933518), 30 November 2026. All four jobs passed (297 backend tests, 89 frontend tests, PostgreSQL and 24 Chromium captures). This is not a production security audit.

## Source findings

This is a targeted source audit of the API, identity, data model and maintenance paths on the baseline, not a penetration test. The existing permission matrix describes target rules; the services and controllers take precedence where the inventory is historical.

| Surface | Observed behaviour | Public-demo implication |
|---|---|---|
| ProjectService / ProjectMembershipService | Project access uses active membership. Membership changes resolve a collaborator by ID from the database. | Unique visitor accounts alone do not prevent cross-visitor membership links. |
| TaskService / TaskAccessService | Project membership or standalone assignee scopes tasks; target project and assignee are validated. | Preserve these rules; isolate all referenced collaborators and projects as well. |
| DocumentService | Resolves project/task permissions on both stored and requested parents. | Preserve parent checks; isolate both parents and documents. |
| AttachmentFileService / AttachmentCleanupWorker | Transfers disabled by default; cleanup uses database queue, a local storage root and scheduled JDBC transactions. | Keep public file operations disabled; no shared storage or unscoped background jobs. |
| CollaboratorController / CollaboratorService | Authenticated GET list/detail queries are global. Collaborator entity returns email, name and descriptive role; password is write-only, system role ignored. Writes require system ADMIN. | Global reads would expose other visitors' synthetic identities and IDs in a shared database. |
| InternalProgramController / InternalProgramService | Global GET list/detail and count; writes require system ADMIN. | Program reads and counts must be confined to the visitor's environment. |
| DashboardService | Project/task data filtered by existing services; collaborator list and internal-program count global. | Scope the entire database, not just project queries. |
| SecurityConfig / AuthController / AuthenticationService / JwtTokenService / CurrentCollaboratorResolver | Stateless signed JWT with numeric collaborator subject and configured issuer, default expiry 15 minutes. Login is public; no demo lease or generation binding. Some global reads only require JWT authentication. | Require an active demo lease for every protected demo API operation; normal login and password changes must not operate in public-demo mode. |
| SensitiveRequestLimitFilter | Process-local limits cover login and selected attachment operations. | Add allocation, general request and write budgets; do not rely on the current filter for capacity control. |
| database/devflow_hub.sql | Foreign keys and cascades; projects/tasks can leave detached rows via SET NULL. SQL includes explicit public schema references; attachment quota is database-wide. | Reset the complete isolated dataset, not just project rows. Do not assume changing search_path alone safely isolates this schema. |
| database/demo_seed.sql | Restricted to database devflow_demo; public local-only credentials, including ADMIN. | Preserve existing CI/local fixture unchanged; create a different guarded public fixture, without known passwords or ADMIN. |

## Proposed decision: fixed-capacity, isolated database slots

Start with a local two-slot proof of concept; two is a test configuration, not a hosting capacity promise. Each slot contains a complete synthetic organisation in its own PostgreSQL database. Each slot has a distinct least-privilege application role with CONNECT and DML permissions only for that database, no cross-database grants, no DDL, no admin role. Revoke inherited PUBLIC connectivity as required and verify grants directly. Use a separate provisioning/reset role outside the public request path. Never connect this deployment to any real or local-development database.

A single backend may route validated leases to a bounded set of preconfigured data sources; a separate backend process per slot is an alternative if resource limits permit. For a routed implementation, select the database before any transaction or repository access. Use an allowlisted server-side slot mapping, not a client-provided database URL, name or header. Disable default/fallback routing; reject missing/invalid routing context. Test JDBC and JPA routing, thread reuse, connection pools, startup schema checks and scheduled jobs. Size the pool and slot count after measuring real host resources. If hosting does not support the required boundaries at no extra cost, do not release writable sessions; a separately labelled read-only demo is a safer fallback.

Why not merely create one collaborator per visitor? Global directory/program queries and membership assignment can cross the intended boundary. Row-level tenancy would require changes to every resource, relation, aggregate, query, uniqueness constraint and cleanup operation, and independent verification of database enforcement. Schema-only routing would need adaptation of hard-coded schema references, pool/session settings and privileges. Separate databases allow existing business rules to remain intact while providing a stronger data boundary. This is a proposal, subject to the isolation and resource tests below.

## Session lifecycle and identity

- Default-off public-demo mode. Keep ordinary/local operation unchanged. A dedicated deployment uses distinct signing secret, issuer/audience, database credentials and HTTPS.
- A minimal anonymous allocation endpoint reserves a READY slot atomically, issues a token for a synthetic non-admin collaborator, binds the signed token to a unique lease ID, slot, generation and absolute expiry, and returns the existing compatible session response. No user-supplied personal data or public passwords. Proposed initial lease TTL: 15 minutes, configurable; no automatic renewal initially.
- Maintain bounded server-side lease state outside visitor databases. Require valid signature, issuer, audience, expiry and active lease/generation for every protected request, including global directory reads. Do not treat JWT subject alone as a routing key. Disable ordinary password login/change-password and system administration in demo mode. Reject normal tokens, expired tokens and revoked leases before touching visitor data. Do not log bearer tokens.
- Allocation must fail closed when no clean slot is available (429/503 with a localised capacity message). Do not share a writable slot. Protect allocation by trusted-proxy-aware limits, global concurrency bounds and write/record budgets; use a fixed-size registry.
- State transitions: READY -> LEASED -> DRAINING -> RESETTING -> READY; failures -> QUARANTINED. Prevent new requests at expiry, drain in-flight transactions, then reset under exclusive slot ownership. Never reset a slot with an active lease. On restart, quarantine or reset unverifiable leases before reuse. No reuse until seed integrity is verified; stale tokens must remain invalid after reset even if numeric IDs repeat.
- Reset the entire disposable database using a separately privileged, allowlisted maintenance path; verify the target and environment before destructive work. Do not use the local seed. Files stay disabled, and the existing attachment worker must be disabled explicitly in the demo deployment or adapted to a verified per-slot maintenance context. Never use a shared storage root for active transfers.

## Public fixture specification

Create a separate guarded fixture for a fictional small software team (no real identities), initially with three projects (product release, API reliability, design system), multiple task statuses/priorities, dates relative to reset time, overdue and unscheduled examples, tracked time and project/task documents. Include a non-admin visitor as project owner/manager where appropriate, fictional colleagues and one restricted project for demonstrating permissions. Other fixture accounts must have unguessable non-public credentials or be unable to authenticate; no ADMIN fixture. Validate exact baseline counts, referential integrity and idempotent reset in disposable local test databases. The separate `database/public_demo_seed.sql` now implements the fixture for two explicitly allowlisted fresh slot databases. It refuses a populated slot rather than attempting an implicit reset. All six accounts are non-admin, with randomly generated passwords hashed and discarded. There are three accessible projects and one restricted project. The 17 tasks include a personal task, overdue and unscheduled examples; there are 14 memberships, eight documents and one internal programme. Attachments are intentionally absent. The GitHub Actions PostgreSQL job runs `scripts/test-public-demo-fixtures.sh` against two newly created databases, checks wrong-target and repeat refusal, baseline counts, least-privilege slot grants and independent canary writes. This is a database-level proof only; API lease routing, reset and public access are not implemented. CI results must be confirmed before treating these checks as passed.

## Internal lease and JDBC routing proof

The guarded fixture revision `fdee224` passed [run 203](https://github.com/danielatorresalmeida/DevFlow_Hub/actions/runs/46504262743), including the two-database fixture, grants and independent-write checks.

The next increment adds package-private, non-Spring-wired classes:
- `DemoLeaseRegistry`: exactly two allowlisted slots, random lease/generation IDs, configurable bounded TTL and concurrent request capacity. Slots begin quarantined, allocation is atomic, expiry/revocation prevents new permits, and reset cannot begin until all permits are returned. Only the matching reset ticket can move a verified slot to READY.
- `DemoSlotTransactions`: explicit slot selection from an acquired permit; no fallback or client-selected data source. Before executing a callback it verifies PostgreSQL database name, current role and session role. It commits or rolls back and closes the JDBC connection before releasing the permit. Callbacks must be synchronous and must not retain connections or JDBC resources.
- `DemoLeaseRegistryTest`: startup quarantine, failed/stale reset tickets, concurrent capacity, expiry, draining, forged leases and revocation.
- `DemoPostgresRoutingTest`: real PostgreSQL canary reads and writes, rollback, crossed data source rejection and revoked-lease rejection. Enabled only in the dedicated disposable CI script with distinct slot credentials; skipped in the normal H2 suite. The script runs the focused Maven test after verifying grants.

This is an internal proof of concept, not runtime routing. No HTTP filter, JWT claims, Spring JPA/JDBC data source wiring, actual database reset, public entry point or frontend change is included. In particular, reset success is supplied by the test caller; a future trusted maintenance implementation must actually verify the seed. Production design must still establish request/transaction lifetimes, connection pool ownership, startup checks, failure handling and the single-instance or distributed lease boundary. New CI results are pending.

## Spring transaction / JPA routing increment

[Run 211](https://github.com/danielatorresalmeida/DevFlow_Hub/actions/runs/46505196609) at `42db682` passed all four jobs, including the dedicated real PostgreSQL JDBC routing test.

This follow-up introduces a package-private `DemoRoutingDataSource` (Spring AbstractDataSource). A trusted synchronous lease scope is established before transaction creation; a missing context, pre-existing transaction/synchronization, nested scope or caller-selected database credentials is rejected. The thread-local scope is removed in finally; it is not inherited by child threads. Every acquired connection must match the allowlisted PostgreSQL database and current/session role. No fallback is defined.

The normal unit suite checks missing/nested/asynchronous context, exception cleanup and transaction ordering. A separate disposable CI test creates an explicit Spring JPA entity-manager factory with the existing entity mappings, uses the existing TaskRepository with Spring Data and JpaTransactionManager, and checks JdbcTemplate against the same routed database. It exercises membership-filtered reads (16 visible tasks, restricted task excluded), changes and rollback, sequential A/B switching, context cleanup and revoked lease rejection. Caches are disabled in the proof. The schema is applied separately to both slots; metadata/DDL access is disabled for this test-only factory, not for the regular application.

No production bean, HTTP security filter, controllers, JWT issuer, real reset or pool configuration is changed. The scope contract requires all JDBC/JPA resources and transactions to finish synchronously before returning; resource escape, asynchronous dispatch, real connection-pool recovery and production startup validation still require explicit enforcement and tests. The proof does not yet establish isolation for all existing endpoints. Latest CI is pending.

## Temporary demo JWT and visitor identity

[Run 217](https://github.com/danielatorresalmeida/DevFlow_Hub/actions/runs/46505822177) at `4db5bc6` passed backend, frontend and PostgreSQL integration, including the dedicated Spring/JPA routing proof. Browser QA was cancelled, so this is not a complete four-job approval.

This increment implements `DemoSessionTokens` and `DemoSessionAccess` as internal, non-registered components. The codec requires a demo-only signing key and issuer, HS256, exact audience, positive numeric subject, lease UUID, slot, generation and expiry. The lease registry uses whole-second expiry to match JWT precision; decoded credentials still require an active lease permit. The access boundary allocates a READY slot, looks up the active synthetic USER visitor inside that database, and issues a response compatible with the existing LoginResponse. On every subsequent call it validates the signature/claims, acquires the lease, and verifies the subject against the visitor in the routed database before invoking synchronous work. Failed allocation revokes the reserved lease. Capacity exhaustion does not create another database.

Unit tests exercise signing, exact expiry, issuer/key mismatch, modified signature and rejection of ordinary tokens. A focused PostgreSQL test checks independent authenticated visitor sessions, bounded capacity, database selection, signed subject mismatch and revoked lease rejection.

This is not yet a running demo profile or HTTP login endpoint. The codec must receive a genuinely distinct secret/issuer from protected configuration when wired. Normal Spring Boot security, controllers and data source remain unchanged. Actual maintenance/reset verification, connection/resource lifetime enforcement, request filters, startup configuration and public rate limits must be implemented and tested before exposure. Latest CI pending.

## Transactional reset of disposable slots

[Run 223](https://github.com/danielatorresalmeida/DevFlow_Hub/actions/runs/46506383349) at `804ded8` passed all four jobs, including the authenticated-session PostgreSQL proof.

The reset increment extracts the canonical fixture into `backend/src/main/resources/demo/public-demo-fixture.sql`. The original guarded public provisioning script includes that body and creates a protected, per-database random identity in `devflow_demo_control.slot_identity`; the normal academic/local fixture remains unchanged. The application role receives no access to the control schema. Existing public proof databases without the marker are not migrated implicitly.

`DemoSlotReset` is an internal maintenance component, not a bean or scheduler. It reserves a reset ticket only for a quarantined or fully drained slot. A distinct reset role must match the database name, current/session role and externally configured provisioning marker. The reset locks only the explicitly enumerated eight tables, rejects unexpected attachment metadata/cleanup state, uses TRUNCATE CONTINUE IDENTITY RESTRICT (no cascade or sequence reset), then restores and verifies the canonical fixture inside the same transaction. A failure rolls back and quarantines the slot; it becomes READY only after a successful commit and connection closure. A failure after commit but before successful close also quarantines it. Sequences may advance on failed inserts, which is acceptable; lease generations, not numeric IDs, invalidate old tokens.

The disposable CI script provisions distinct maintenance identities with explicit SELECT/INSERT/TRUNCATE grants on the fixture tables, sequence usage and read-only access to the protected marker. A focused PostgreSQL test checks incorrect marker refusal without data loss, restoration of changed/created/deleted content, unchanged other slot, active/in-flight reset refusal, stale lease rejection, quarantine for unexpected attachment metadata and application-role marker denial. It runs after the other proofs so reset cannot invalidate their canaries. Latest CI pending.

Before wiring this into a public deployment, enforce single-instance/exclusive maintenance ownership, connection lifetime and pool shutdown/draining, verify separate deployment/cluster permissions and storage state, add bounded retry/scheduling and operational failure tests, and integrate the Spring Boot profile and HTTP security chain. No scheduler currently invokes the reset automatically; no real user databases are touched. This increment does not publish a public endpoint.

## Closed Spring Boot validation profile and scheduled maintenance

[Run 229](https://github.com/danielatorresalmeida/DevFlow_Hub/actions/runs/46507219294) passed backend, frontend and Browser QA but the PostgreSQL job failed on a malformed dollar-quoted fixture guard. The delimiter was corrected in `fea442f`; the isolated correction run 230 was superseded/cancelled. The reset proof must pass on the current revision before claiming it is verified.

The new `demo-validation` profile is strictly local and opt-in (`DEVFLOW_DEMO_ENABLED=true`). It binds to 127.0.0.1, requires explicit allowlisted local PostgreSQL URLs, app/reset passwords, protected slot markers and distinct JWT secrets/issuers. The routed data source has no fallback; startup verifies the two application connection identities. SQL init, schema generation, open-in-view, ordinary administrator bootstrap, attachment transfers and attachment cleanup are disabled. The profile uses unpooled, timeout-configured connections; regular application configuration is unchanged. All HTTP paths, including ordinary login and future demo allocation, are denied by a dedicated security chain. This is not a public deployment profile.

`DemoMaintenance` runs after startup and then periodically (30 seconds by default), attempting reset only for quarantined or draining slots. It tries each slot at most once per tick, allows three consecutive failures before requiring intervention/restart, and never logs credentials or markers. The reset transaction takes a per-database advisory transaction lock to prevent simultaneous reset transactions. This lock does NOT establish cross-process ownership of visitor leases: a hosted configuration must enforce that boundary separately. The current local validation profile must not be used by multiple processes sharing slots.

The CI script executes the reset proof and then `DemoRuntimeProfileTest` against the disposable service. The latter starts the actual Boot context with a random local port, waits for scheduled readiness, verifies denied HTTP requests, allocates two sessions internally, changes A, revokes A, verifies automatic restoration and old-token rejection while B remains leased. Unit tests cover bounded failure attempts and missing explicit opt-in. The latest candidate is pending CI.

Remaining gates: confirm all four jobs and focused tests, enforce complete request/transaction/pool ownership and resource budgets, add a separate hosted runtime profile and HTTP session security boundary with all-endpoint integration tests, then frontend integration and hosting. Never enable public access using the closed validation profile or run reset tests on ordinary databases.

## Local HTTP integration and process ownership

[Run 238](https://github.com/danielatorresalmeida/DevFlow_Hub/actions/runs/46509034793) at `a3383e8` passed all four jobs, including the corrected transactional reset and full closed Spring Boot profile/scheduled maintenance proof.

This increment retains the loopback-only `demo-validation` profile and adds an additional default-off `DEVFLOW_DEMO_HTTP_ENABLED=true` switch for local HTTP testing. With the switch off, the chain denies every request. With the switch on, POST /api/demo/session allocates a READY slot, requires the X-DevFlow-Demo: 1 header, returns the existing LoginResponse with no-store, and returns 429 when capacity is unavailable. Allocation attempts are capped at 12 per minute per local process. This is not a public abuse-prevention policy.

`DemoLocalHttpFilter` accepts only explicitly enumerated API methods/paths, validates a demo Bearer JWT, acquires the lease, verifies the synthetic visitor in the selected database and installs the cryptographically verified JwtAuthenticationToken before calling the existing controllers. Security and routing context are removed when synchronous work finishes. Async servlet dispatch is disabled for these calls. Ordinary login/password changes, collaborator and internal-program writes, file upload/download/deletion, and unspecified routes are rejected. Existing project/task/document/member permissions remain authoritative. There is no public deployment, frontend change, or hosted profile.

`DemoExclusiveOwnership` holds dedicated PostgreSQL session advisory locks in both slots for the local process lifetime, acquired before the routed data source starts. A second cooperating runtime is rejected. New lease scopes and maintenance check both dedicated sessions and fail closed on detected connection loss; the guard does not reconnect. This is a local ownership guard, not distributed fencing: connection loss during an already admitted request, escaped JDBC resources, process failover and hostile/out-of-band database clients remain unresolved boundaries. Production must not share these databases across instances.

The extended real Boot integration test starts the opt-in local HTTP mode, checks a competing runtime is denied, allocates two sessions, checks capacity and missing/invalid/revoked tokens, reads real project/task/document/member/dashboard/directory/program endpoints, changes a task status through the existing API and verifies the other slot is unchanged. Normal login, password change, administrative writes and file transfer requests must be denied. The earlier closed-profile test remains. Current revision pending CI.

Remaining public gates include complete endpoint and concurrency coverage, bounded write/record/request/body budgets, connection lifecycle and failure fencing, explicit session end, frontend localisation and access, hosting feasibility and independent review. Do not expose this validation profile outside the local machine.

## Session budgets and explicit exit

The preceding local HTTP revision `f3418ad` was still pending when this increment started (run 248). Do not treat that revision as independently approved.

Each lease has an atomic lifetime budget (600 HTTP requests, of which at most 120 may be mutations, by default). The registry checks the exact lease identity and expiry before charging; failed or concurrently rejected requests that have already been charged do not refund the budget. A write budget exhausted by one session does not block the other session or remaining reads. The counters are reset only on a fresh lease. The limits can be lowered in the local test profile using app.demo.http.max-requests and app.demo.http.max-writes. Internal test and maintenance calls do not use the HTTP budget.

The local HTTP boundary rejects transfer-encoded requests (411), declared bodies exceeding 32 KiB (413), unexpected bodies on GET, DELETE, allocation and exit (400), and non-JSON nonempty bodies on the remaining routes (415). This is a declared-length check for the local HTTP/1.1 validation environment, not an independently verified public ingress byte limit. The public deployment will still require enforced ingress limits, timeout and request-rate controls, record/space quotas and complete concurrency/connection-lifetime tests.

POST /api/demo/session/end requires the verified demo Bearer token and an empty body. It verifies the visitor inside the routed database and revokes that exact lease while holding its scope, then responds 204. Ending a session does not spend the request budget. Subsequent requests with the old token are rejected; the slot remains unavailable until in-flight permits are released and scheduled restoration succeeds. There is no shared logout state across slots.

Unit tests exercise separate request/write counters, fresh generations, HTTP body policy, quota-to-429 mapping and exit. The real Boot HTTP test uses a lowered mutation budget to verify a second write in A returns 429 while B can still write; it also checks oversized-body rejection, unauthenticated/invalid exit, explicit exit, old token rejection and restored task status after reallocation. All current test results remain pending CI. No public hosting, ordinary database changes, frontend changes or automatic merge.

## Opt-in visitor frontend

[Run 257](https://github.com/danielatorresalmeida/DevFlow_Hub/actions/runs/46513918700) at `9da1e5b` passed all four jobs, including the local HTTP integration, budget and exit tests.

The visitor UI is enabled only by `VITE_DEMO_MODE=true` when running or building the frontend. It requires the separately enabled local backend validation profile and same-origin API proxy. The regular login form and session storage remain the default. Demo mode replaces the login form with a guest entry, explicitly warns against entering personal data, and calls the allocation endpoint with the required confirmation header. The existing session provider handles expiry and the normal protected routes; demo sessionStorage uses a separate key.

The shared workspace header displays a theme-aware remaining-time notice and an explicit End demo action, which calls the server before clearing local authentication. Failed exit requests can be retried; expiry remains the server-side fallback. Attachment transfer controls are hidden in demo mode, while document text editing still uses the existing permissions. New interface and local HTTP error messages have PT-PT and EN-GB translations. Seeded content remains fictional English text, not translated domain data.

Frontend tests cover ordinary login by default, guest entry/capacity feedback, session storage separation and explicit server-side exit. The current candidate still requires CI verification and a dedicated browser journey through the real local demo frontend/backend, including mobile layout, language switching, theme, expiry, two independent browser contexts and actual screenshots. Public ingress/resource safeguards, hosting review and portfolio publication remain unresolved. No hosted service or local user database has been changed.

## Real browser visitor journeys

[Run 265](https://github.com/danielatorresalmeida/DevFlow_Hub/actions/runs/46517549079) at `0eb2759` passed all four existing jobs, including the new frontend unit tests.

The Chromium job now runs `scripts/test-public-demo-fixtures.sh --browser` after the ordinary browser journeys and process shutdown. This reuses the guarded fresh-slot provisioning and grant assertions on the disposable CI service, builds the opt-in frontend, starts the actual local demo Boot profile and preview proxy, and waits for both slots to be restored. All generated credentials and markers remain in the temporary subprocess environment and are not uploaded. The test-specific maintenance interval is one second; the normal default remains 30 seconds.

`scripts/demo-browser-qa.py` opens independent browser contexts, tests guest entry without personal information, live PT-PT/EN-GB capacity feedback, theme and language persistence, a third visitor receiving capacity feedback, real Kanban mutation in A with B unchanged, restricted resources, document transfer controls, explicit session exit, reallocation with restored task status and client expiry through Playwright clock simulation. The latter is a browser-only clock test, not a real elapsed-time server expiry proof; the backend lease/JWT tests cover server expiry. Mobile, tablet and desktop screenshots and axe/overflow reports are captured separately from the ordinary QA artifact as `devflow-public-demo-browser-qa`. They are generated from the real application, not mockups; no screenshot is claimed until CI produces it. Critical/serious automated accessibility findings, horizontal page overflow and page errors fail the test, but do not constitute a WCAG certification.

The new workflow is pending. Hosted ingress, database quotas, failure fencing and deployment review remain required. No local user databases, DNS, main branch or portfolio have been changed.

## Database resource guard increment

This increment is on a separate stacked branch based on `b8dbc29`, so it does not cancel the parent PR 62 browser validation (run 271). The results of that run and this increment must both be reviewed before integration.

`database/public_demo_resource_guards.sql` installs only on the two provisioned disposable demo databases, using their protected identity marker. It creates private transactional counters for projects (25), tasks (100), documents (60) and memberships (150), and byte constraints on project/task descriptions (8192 each) and document content (16384). Atomic counter updates serialize concurrent changes to the same budget row; rollback restores counters, deletes release capacity, and TRUNCATE resets counters before fixture restoration. The trigger function uses a fixed search path and is not callable by public roles. The normal application schema is unchanged. The reset process must preserve this private schema and the new triggers.

The disposable CI role provisioning adds connection limits (8 per app role and 2 per reset role), role/database statement and lock timeouts, idle-in-transaction timeouts and a 16 MiB per-process temporary-file limit. These are CI role defaults, not a hard aggregate disk quota or a substitute for hosted ingress limits. The new Python test checks unprivileged byte-limit rejection, control table denial, timeout settings, transactional rollback, concurrent inserts competing for one remaining task, independent slots and counter consistency; it runs before and after the runtime reset tests.

These thresholds are initial validation choices, not measured capacity. There is no hosted provisioning or migration yet; startup enforcement of required guard versions, physical disk/WAL capacity, ownership-loss fencing, connection resource lifetimes, database-wide permissions, and public ingress budgets still require review. Current tests pending. No changes to user databases, main or hosting.

## Acceptance tests before any public deployment

1. Normal application regression: existing backend, frontend, PostgreSQL and browser jobs pass unchanged; public allocation is unavailable by default.
2. Allocate A and B simultaneously with distinct leases; verify distinct database identities, credentials, data sources and registry ownership. At capacity, a third allocation fails without sharing or creating an unbounded pool.
3. Insert unique synthetic canaries into A and B. Verify project/task/document/member/attachment metadata, collaborator/program detail/list and dashboard counts for both; attempt direct GET/POST/PUT/PATCH/DELETE against foreign references. Numeric IDs can overlap across databases: an ID resolving to an own record is not itself a leak. Verify that only the correct database is affected, using canaries and independent database assertions, and reject inaccessible references.
4. Verify no cross-slot reads, writes, membership joins, task/document moves or ownership transfers, including requests replayed under the wrong lease. Reject token tampering, foreign issuer/audience, missing lease, expired/revoked lease and stale generation after slot reuse.
5. Exercise concurrent allocation/reset, in-flight request draining, pool reuse, exceptions, worker jobs, process restart, and failed seeding. A failure must quarantine a slot or deny access; never fall back to another database.
6. Verify public uploads/downloads are blocked at the backend, ordinary login/password change and admin operations are denied, resource budgets enforced, and no secret or public admin credential is exposed.
7. Test actual hosted HTTPS, request limits, database grants, memory/connection budget, restart behaviour, expiry/reset and cost constraints. No paid services or DNS changes without approval. Only link from the portfolio once the integrated candidate and deployed demo have passed review.

## Implementation order

A. Add separate guarded public fixture and local two-database validation with no anonymous endpoint.
B. Build lease registry and isolated routing proof of concept; test independent database state and failure paths before exposing allocation.
C. Implement opt-in demo authentication and bounded lifecycle/reset; add direct API and browser tests.
D. Measure deployment requirements, evaluate free hosting, independently review and integrate stacked PRs through branch protection. Preserve `feature/workspace-dashboard` baseline until integration.

No production, DNS, hosting, database or credentials have been changed by this audit.
