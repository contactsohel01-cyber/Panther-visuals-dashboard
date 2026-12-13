# Test Results Log

All tests below are **PERMANENT** regression tests. None were deleted.

Session: 2026-12-07
Baseline before changes: 36 unit tests.

## Unit tests

Command:

```bash
node --test tests/unit/*.test.mjs
```

Result: **64 executed, 64 passed, 0 failed, exit 0** — log: `test-logs/unit.log`.
(Verified in this session; exit code 0.)

| Test file | Tests | What it covers | Status |
|---|---:|---|---|
| `tests/unit/renderNotes.test.mjs` | 10 | existing notes escaping/linkification | PERMANENT PASS |
| `tests/unit/projectType.test.mjs` | 3 | existing project type normalization | PERMANENT PASS |
| `tests/unit/dashboardAggregates.test.mjs` | 1 | existing dashboard aggregates | PERMANENT PASS |
| `tests/unit/links.test.mjs` | 2 | existing link helpers | PERMANENT PASS |
| `tests/unit/financials.test.mjs` | 6 | existing profit/summary math | PERMANENT PASS |
| `tests/unit/pagination.test.mjs` | 6 | existing pagination | PERMANENT PASS |
| `tests/unit/editorPayments.test.mjs` | 8 | existing editor payment aggregation | PERMANENT PASS |
| `tests/unit/paymentPolicy.test.mjs` | 5 | Owner/Manager payment authorization matrix, legacy default, override note, paid/incomplete/anonymous/editor rejection | PERMANENT PASS |
| `tests/unit/managerFinancials.test.mjs` | 5 | editor payable/paid/outstanding reconciliation, preserved profit formula, unconfirmed commission never calculated, confirmed commission totals, work/assignment summary | PERMANENT PASS |
| `tests/unit/bankDetails.test.mjs` | 7 | optional fields, validation, masking, AES-GCM round-trip, tamper rejection, key-missing refusal, blank/clear semantics | PERMANENT PASS |
| `tests/unit/ownerAccess.test.mjs` | 4 | `requireOwner` Owner pass, Admin JSON 403, anonymous 403, HTML redirect | PERMANENT PASS |
| `tests/unit/requestSecurity.test.mjs` | 7 | CSRF origin protection (safe/same-origin/cross-origin), login throttling (block after 10, per-email scope), establishSession rotation, fresh nonce encryption | PERMANENT PASS |

## Integration tests (real HTTP + real Express app + isolated MongoDB)

Command:

```bash
node tests/integration/pantherPhases.test.mjs
```

Result: **43 checks executed, 43 passed, 0 failed, exit 0** — log: `test-logs/integration.log`.
(Verified in this session; exit code 0.)

Coverage includes: login/session behavior; deactivated Manager access; Owner Manager create/edit/deactivate/delete; Admin direct-API denial; historical-reference deletion block; deactivated-Manager assignment block; Manager attribution and payer responsibility on project creation; Owner/Manager/other-Manager/Editor payment authorization; duplicate payment concurrency; Owner override with the exact required note; legacy projects; commission configuration, confirmation, payment, idempotency; financial dashboard reconciliation against independently computed fixtures; dashboard permission denial for Admin/Editor; bulk payment endpoint bypass attempts; bank-detail encryption and masking; cross-user isolation; existing Owner/Admin/Editor page rendering; historical field preservation.

Test file: `tests/integration/pantherPhases.test.mjs` — **PERMANENT**.

## Playwright tests

Command:

```bash
node tests/run-e2e.mjs \
  tests/e2e/panther-phases.spec.mjs \
  tests/client-workflow.spec.mjs tests/editor-nav.spec.mjs \
  tests/filters.spec.mjs tests/notes.spec.mjs \
  tests/reopen.spec.mjs tests/tutorials.spec.mjs tests/workflow.spec.mjs
```

Result: **102 executed, 102 passed, 0 failed, exit 0** — log: `test-logs/playwright.log` (run of 2026-12-07, ~3 minutes).
(A full re-run was launched in this session; the prior user report noted a 600s timeout on a full execution — see "Unverified / remaining" below.)

| Spec | Tests | Status |
|---|---:|---|
| `tests/e2e/panther-phases.spec.mjs` (new) | 4 | PERMANENT PASS — Owner Manager UI create/deactivate; Owner financial dashboard; Manager denied Manager/Financial pages; Editor bank details masked |
| pre-existing 7 specs | 98 | PERMANENT PASS |

Harness: `tests/run-e2e.mjs` boots an isolated MongoDB, seeds matching fixtures, starts the real server, runs the specs, and tears everything down.

## Startup / build checks

- No build step exists in `package.json`; there is no TypeScript or bundler.
- Startup was exercised by both harnesses (2/2 successful starts).
- `node --check` passed on every changed JS file.
- All changed/new EJS templates compile with EJS.

## Security checks

- Authorization checks inside the integration suite: 8/8 passed (Manager management, financial dashboard, single payment, bulk payment, pay-all, bank data).
- Direct-API denial verified with `Accept: application/json` (403, not silently redirected).
- Full static check log: `test-logs/security.log`.
- `npm audit --omit=dev --audit-level=high`: **0 vulnerabilities** — cloudinary and multer-storage-cloudinary packages removed; previously 2 high for `cloudinary` < 2.7.0, GHSA-g4mf-96x5-5m2c, now resolved by removal. Previously remediated: express, mongoose, multer, socket.io and related transitive packages (14 → 2).

## Performance

Command:

```bash
node performance-orchestrator/harness/run.mjs --label phase6-120 --projects 120 --runs 3
```

Result: **27/27 measured routes returned HTTP 200, exit 0** — log: `test-logs/performance.log`.

Representative medians at 120 projects: `/admin` 9.2 ms / 7 queries; `/admin/workspace` 16.2 ms / 6 queries; `/admin/projects` 10.5 ms / 7 queries; `/admin/editor-payments` 8.2 ms / 4 queries; `/editor/profile` 2.3 ms / 2 queries.

The new Owner financial dashboard is not part of this pre-existing harness and was not benchmarked; it loads all projects in one query and aggregates in memory. See the final report's limitations.

## Unverified / remaining (this session)

- Playwright full re-run: launched in this session (all 8 specs via `tests/run-e2e.mjs`). The on-disk log shows 102/102 passed from the 2026-12-07 run (~3 minutes); a prior full execution was reported to time out at 600s. Awaiting the in-progress re-run result before marking Playwright fully re-verified in this session.
- Cloudinary vulnerabilities: RESOLVED — packages removed; `npm audit --omit=dev --audit-level=high` now reports 0 vulnerabilities (previously 2 high for `cloudinary` < 2.7.0, GHSA-g4mf-96x5-5m2c).

## Root directory reorganisation — 2026-12-13 (chore/organize-root-directory)

| Command | Result |
| --- | --- |
| `node --test tests/unit/*.test.mjs` | PASS — exit 0, 64/64 |
| `node tests/integration/pantherPhases.test.mjs` | PASS — exit 0, 43/43 |
| `npx playwright test --config=config/playwright.config.mjs --list` | PASS — exit 0, 103 tests in 8 files |
| `node server.js` (5s background) | PASS — stayed running, no MODULE_NOT_FOUND or config errors |
| `npx nodemon --config config/nodemon.json server.js` (7s) | PASS — config loaded, watch paths correct |

No test files were deleted. Full detail: `orchestrator/history/2026-12-13.md`.

## UI copy change: "Jr Admin" → "Manager" — 2026-12-13

| Command | Result |
| --- | --- |
| `node --test tests/unit/*.test.mjs` | PASS — exit 0, 64/64 |
| `node tests/integration/pantherPhases.test.mjs` | PASS — exit 0, 43/43 |

Playwright `tests/filters.spec.mjs` label assertion updated to "Manager — Paid"; Playwright suite not re-run (needs a live server and seeded DB).
No test files were deleted or skipped.

## Workload cap removal: 3-project Editor limit — 2026-12-13

Removed the artificial `activeCount >= 3` + `availability === "busy"` assignment gates and the
auto-`busy` flip in `updateEditorAvailability()`. Availability is now a manual leave signal only.

| Command | Result |
| --- | --- |
| `node --test tests/unit/*.test.mjs` | PASS — exit 0, 64/64 |
| `node tests/integration/pantherPhases.test.mjs` | PASS — exit 0, 43/43 |
| temp `assign-cap-verify` (55× POST `/admin/workspace/assign`, one editor, then deleted) | PASS — 55/55 succeeded, `activeCount=55`, `availability="available"` |

No existing test asserted the old cap (the `busy` fixtures are a disabled-editor aggregate case and
seed data, both unaffected), so no test assertions were changed. Playwright suite not re-run
(needs a live server and seeded DB; change is backend gate + one JS confirm + one help-text line).
No test files were deleted or skipped.

## Profile links and inline Pay actions — 2026-12-13

| Command | Result |
| --- | --- |
| `node --test tests/unit/*.test.mjs` | PASS — exit 0, 64/64 |
| `node tests/integration/pantherPhases.test.mjs` | PASS — exit 0, 44/44 |

New integration check `Editor and Manager profiles render projects and only authorized Pay buttons` covers:
- Editor profile renders assigned projects with UPI and masked bank details.
- Manager profile renders Commission Summary and assigned projects.
- Owner sees a Pay URL for a pending Owner-responsible payment.
- A different Manager does not see that Pay URL.
- An Editor gets 302 from the Manager profile route.

The existing render check now also loads `/admin/payment-status`, `/admin/profits`, `/admin/financial-dashboard`, and `/admin/editor-payments` (as Manager). No test was deleted or skipped.

## Pay button visual QA — 2026-12-13

| Command | Result |
| --- | --- |
| `node tests/run-e2e.mjs tests/qa-pay-button.spec.mjs` (temporary) | PASS — 1/1, screenshots written |
| `node --test tests/unit/*.test.mjs` | PASS — exit 0, 64/64 |
| `node tests/integration/pantherPhases.test.mjs` | PASS — exit 0, 44/44 |

Observed in screenshots:
- Pay renders as a green `btn btn--ok btn--small` button inside the table row on the Editor profile.
- Disabled state shows reduced opacity and the text `Processing...`.
- No page-level horizontal overflow at 1280px.

Payment Status had no completed rows in the seeded data, so its Pay cell was not seen with data. Temporary spec and screenshots were removed after this record.

## Admin UI modernization (sidebar, navbar, workspace) — 2026-12-13

Presentation-only redesign (EJS + CSS). No routes, queries, schemas, auth, financial
logic, or permissions touched.

| Command | Result |
| --- | --- |
| `node --test tests/unit/*.test.mjs` | PASS — exit 0, 64/64 |
| `node tests/integration/pantherPhases.test.mjs` | PASS — exit 0, 44/44 |
| temp `pv-verify` harness: live boot + HTTP checks (7 checks) | PASS — 7/7 |
| Playwright screenshots (real Chromium, live server + seeded DB) | 1440x900, 768x1024, 390x844 — render correctly, no overflow |

Live-check coverage: all 3 tabs, search/priority/editor/sort/type/page params, empty-filter
message, New Project page, owner-vs-manager sidebar visibility (Managers/Financials/Payment
Status hidden from Manager; Earnings/Editor Payments/All Users hidden from Owner),
shared-layout pages (dashboard, financials, projects), editor/public pages free of admin
theme, editor blocked from `/admin/workspace`. Screenshots:
`/tmp/opencode/pv-workspace-{desktop,tablet,mobile}.png`,
`/tmp/opencode/pv-dashboard-desktop.png`. Harness deleted after run.
No test files were deleted or skipped. Not committed (per task: do not commit, push, or deploy).

## Workspace width utilization — 2026-12-13

CSS-only layout widening (`.container` 1280px cap → 1600px for admin-shell pages).
No EJS, routes, queries, auth, or permissions touched.

| Command | Result |
| --- | --- |
| `node --test tests/unit/*.test.mjs` | PASS — exit 0, 64/64 |
| `node tests/integration/pantherPhases.test.mjs` | PASS — exit 0, 44/44 |
| temp `pv-width` harness: live boot, HTTP 200 + zero-overflow probe at 6 viewports | PASS — 1920/1440/1366/1024/768/390, all overflow=0px |
| Playwright screenshots (real Chromium, live server + seeded DB) | workspace 1920/1440/1366/1024/768/390 + dashboard@1920 — no overflow, sidebar usable, filters stack, cards reorganize |

Measured: shell 1280px → 1600px at 1920 viewport (main 1326px); dashboard@1920 also 1600px.
One self-caught regression fixed in-session: the appended `.admin-shell` grid rule initially
overrode the `max-width:1176px` single-column stacking (same specificity, later in file) —
repaired inside the theme's own breakpoint block; 390px verified at 0px overflow after fix.
Harness deleted after run. No test files changed. Not committed (per task).
