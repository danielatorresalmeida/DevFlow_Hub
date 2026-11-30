# Browser QA

The Browser QA (Chromium) job in Build validation starts a fresh PostgreSQL 18 database named devflow_demo, builds the actual Spring Boot and React applications, and runs scripts/browser-qa.py using Playwright and axe-core. The database, files and accounts are disposable CI fixtures; never point the test at a production deployment.

## Coverage
- Owner sign-in, project search, document creation/removal, exact-byte attachment upload/download/deletion, Kanban persistence after reload, task detail and calendar.
- Live Portuguese and dark-theme preferences, persisted after reload.
- Desktop (1440×900), tablet (768×1024), mobile (390×844) screenshots.
- Viewer read-only controls and outsider denial of direct resource URLs.
- WCAG 2.0/2.1 A/AA automated axe checks and page-level horizontal overflow detection.
- npm audit for runtime and development dependencies (high severity threshold).

## Evidence
Open the latest Build validation run in GitHub Actions, select Browser QA (Chromium), and download devflow-browser-qa from Artifacts. The archive contains PNG screenshots and report.json, even when a test fails after the browser starts. The report lists completed screens, accessibility findings and JavaScript page errors. A failed journey, serious/critical automated accessibility finding, page overflow or JavaScript error fails the job.

Automated checks do not certify WCAG compliance. Human review of keyboard flow, translations, layout, contrast and real device behaviour remains necessary. Baseline verified on 30 November 2026: [run 191](https://github.com/danielatorresalmeida/DevFlow_Hub/actions/runs/46490028564), commit `c004318`, passed Backend (297 tests), Frontend (86 tests), PostgreSQL integration and Browser QA. Chromium captured 22 screens with zero recorded findings and zero page errors; npm audit reported zero known vulnerabilities at the time. This evidence applies to that commit, not subsequent changes. This is not a public deployment; uploads are enabled only for disposable trusted test data.
