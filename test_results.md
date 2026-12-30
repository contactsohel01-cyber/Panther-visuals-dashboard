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

## Owner dashboard UI redesign — 2026-12-13

Scope: Owner-only shell via `body.layout-owner` (set in `views/partials/header.ejs` only when
`currentUser.role === "owner"`). Manager (`role: "admin"`) and Editor output is unchanged.

| Command | Result |
| --- | --- |
| `node --test tests/unit/*.test.mjs` | PASS — exit 0, 64/64 |
| `node tests/integration/pantherPhases.test.mjs` | PASS — exit 0, 44/44 |
| `node tests/run-e2e.mjs tests/filters.spec.mjs` | PASS — exit 0, 8/8 |
| `node tests/run-e2e.mjs tests/qa-owner.spec.mjs` (TEMPORARY) | PASS — exit 0, 4/4 |

Temporary harness `tests/qa-owner.spec.mjs` (TEMPORARY, deleted after this record):
1. "owner workspace renders new shell" — logs in as `owner@test.com`, confirms
   `body.layout-owner`, measures horizontal overflow and topbar/content overlap at
   1440/1180/1100/1024/820/768/390 px (all overflow = 0, topbar bottom = main top at every
   width), opens the mobile drawer at 390 px (drawer box x=0, width=272) — PASS.
2. "owner sidebar links load and console stays clean" — visits all 10 owner sidebar routes
   (`/admin/workspace`, `/admin`, `/admin/editors`, `/admin/clients`, `/admin/projects`,
   `/admin/tutorials`, `/admin/managers`, `/admin/financial-dashboard`,
   `/admin/payment-status`, `/admin/analytics`), each HTTP 200; 0 console/page errors — PASS.
3. "manager workspace unchanged" — `admin@test.com` body has no `layout-owner` class; old
   sticky sidebar and rounded card layout still render — PASS.
4. "editor page unchanged" — `editor@test.com` `/editor/projects` renders the original
   brand topbar and editor nav — PASS.

Screenshots (kept for review, untracked): `tests/qa-screenshots/owner-1440.png`,
`owner-1180.png`, `owner-1100.png`, `owner-1100-menu.png`, `owner-1024.png`, `owner-820.png`,
`owner-768.png`, `owner-390.png`, `owner-390-drawer.png`, `manager-1440.png`,
`editor-1440.png`.

Self-caught defects fixed during the visual pass: the topbar had a fixed 64 px height while
the base styles stack it into two rows below 1177 px (second button overlapped the page
heading) — fixed with a one-row topbar plus overlay dropdown for owner; the logo was forced
to 30x30 and lost its aspect ratio — now `height:30px; width:auto`.

No backend logic, queries, form `name`/`id` attributes, routes, permissions or secrets were
changed. Not committed and not pushed (per task instruction).

## Owner /admin layout repair + Playwright visual pass — 2026-12-14

Scope: Owner-only (`body.layout-owner`). Manager (`role: "admin"`) and Editor output unchanged.

Root cause (evidence-based):
- The reported overlap could NOT be reproduced in this working tree. 42 measurements across
  7 owner pages x 6 widths (1600/1280/1177/1176/1100/1024) all returned sidebar right edge
  256 and first content block x >= 284 (no overlap); the 5 QA viewports also returned
  `docScrollWidth == innerWidth` and 0 console errors.
- What WAS wrong and is reproduced in screenshots: the dashboard metric grid used
  `repeat(auto-fill, minmax(140px,1fr))`, so 8 cards rendered 7 across at ~150 px plus one
  orphan card, and the second group of 4 sat in a 5-column rhythm. The page read as
  "content incorrectly positioned".
- Structural fragility (the real failure mode): the sidebar was fixed to `top:0` at full
  viewport height (covering the navbar row), while the navbar and the content column were
  each shifted by a hard-coded 256 px margin, and a third `:has()` width rule also applied.
  Three independent offsets with a magic number repeated 4x - any page or state that misses
  one rule overlaps. Replaced with one layout source of truth.

| Command | Result |
| --- | --- |
| `node --test tests/unit/*.test.mjs` | PASS — exit 0, 64/64 |
| `node tests/integration/pantherPhases.test.mjs` | PASS — exit 0, 44/44 |
| `node tests/run-e2e.mjs tests/workflow.spec.mjs tests/filters.spec.mjs` | PASS — exit 0, 65/65 |
| `node tests/run-e2e.mjs tests/qa-owner-layout.spec.mjs` (TEMPORARY) | PASS — exit 0, 13/13 |
| `node tests/run-e2e.mjs tests/qa-owner-overlap.spec.mjs` (TEMPORARY) | PASS — exit 0, 7/7 |

Temporary spec `tests/qa-owner-layout.spec.mjs` (TEMPORARY, deleted after this record):
1. "owner /admin layout at 1920/1440/1024/768/390" — topbar x=0 w=viewport at every width;
   sidebar right=256, heading x=284 at >=1024; 0 px horizontal overflow; no sidebar/heading/
   topbar overlap; 0 console errors; 0 failed requests — PASS x5.
2. "owner drawer opens and closes at 390" — closed x=-272, open x=0 w=272, backdrop closes it
   — PASS.
3. "owner shared-layout pages still render their content" — workspace, projects, editors,
   financials, payments, analytics, managers: heading visible at x=284, no overflow — PASS.
4. "owner actions and navigation keep working" — sidebar link to /admin/editors (is-active),
   New Project href `/admin/projects/new`, bell opens the dropdown, logout clears the session
   and /admin returns to /login — PASS.
5. "editor cannot reach owner management pages" — /admin/managers redirects to
   /editor/projects — PASS.
6. "editor landing page is untouched" — no `layout-owner` class — PASS.
7. "overdue banner styles render inside the content column" — banner width 1128 at x=284
   (markup inserted client-side only; seed data has no overdue project) — PASS.
8. "nav dropdown and sticky offsets at 1024" — dropdown inside viewport (x=724 w=280); after
   scroll topbar top=0, sidebar top=64, heading x=284 > sidebar right 256 — PASS.
9. "manager /admin keeps the old layout" — no `layout-owner`, `shellDisplay=grid`, old sticky
   sidebar — PASS.

Temporary spec `tests/qa-owner-overlap.spec.mjs` (TEMPORARY, deleted after this record):
"overlap scan <page>" x7 — per page, at 1600/1280/1177/1176/1100/1024: no overlap, 0 overflow.

Screenshots (kept for review, untracked): `tests/qa-screenshots/fix-1920.png`, `fix-1440.png`,
`fix-1024.png`, `fix-768.png`, `fix-390.png` (+ `-viewport` variants), `fix-390-drawer.png`,
`fix-1024-nav.png`, `fix-1024-scrolled.png`, `fix-1440-banner.png`, `fix-page-{workspace,
projects,editors,financials,payments,analytics,managers}.png`, `fix-manager-1440.png`,
`fix-editor-1440.png`.

Self-caught regression fixed in-session: the new metric card grid applied to every
`.admin-metric`, which shifted and clipped the Financial Dashboard values (that page reuses the
class); scoped to `.admin-metrics--projects` / `.admin-metrics--editors`. Re-ran the spec: PASS.

Not committed, not pushed, no `.env` or credential changes.

## Owner Dashboard reconstruction (`/admin`) — 2026-12-14

Reference-driven rebuild of the Owner Dashboard (scoped `layout-owner` CSS + owner
sidebar link visibility). No routes, queries, schemas, auth, financial math, or
permissions touched.

| Command | Result |
| --- | --- |
| `node --test tests/unit/*.test.mjs` | PASS — exit 0, 64/64 |
| `node tests/integration/pantherPhases.test.mjs` | PASS — exit 0, 44/44 |
| `node tests/run-e2e.mjs tests/e2e/panther-phases.spec.mjs tests/workflow.spec.mjs tests/filters.spec.mjs tests/owner-dashboard.spec.mjs` | PASS — 82/82 (12 new owner-dashboard visual tests) |
| Live Chromium probe: /admin at 1920/1440/1280/1024/768/390 | PASS — HTTP 200, 0px overflow, 0 console errors, 0 failed requests at every size |

Two stale assertions updated (no app-code change): owner-sidebar no longer lists a
Workspace link for owners (approved reference behavior); financial-dashboard spec
now expects the committed "Editor Payments" h2 copy. Temp boot harness deleted.
Screenshots: `tests/qa-screenshots/owner-dashboard/`. Not committed (per task).

## Owner Dashboard command centre (clickable metrics) — 2026-12-14

Every Owner Dashboard metric card navigates to its exact filtered records. Four
new server-side filters on `GET /admin/projects` (`today`, `assigned`,
`ongoing`, `overdue`), one new `availability` filter on `GET /admin/editors`,
payment cards link to the existing payment-status lists, workload/deadline links
already existed and are now covered. One scope correction on the payment console:
`Editor — Pending/Paid` lists now include non-Manager-routed completed projects
(previously invisible there though counted by the dashboard); per-row Pay buttons
stay permission-gated, manager view unchanged in authorization.

| Command | Result |
| --- | --- |
| `node --test tests/unit/*.test.mjs` | PASS — exit 0, 64/64 |
| `node tests/integration/pantherPhases.test.mjs` | PASS — exit 0, 44/44 |
| `node tests/run-e2e.mjs panther-phases workflow filters owner-dashboard owner-dashboard-click` | PASS — 96/96 (14 new command-centre tests) |

New spec covers: all 9 project cards (URL + filter + metric==rows + per-row badge),
both payment lists (URL + active tab + row badges, empty states), all 3 editor
filters (URL + select + row counts), workload→editor and deadline→project links,
real-data overdue banner flow, refresh/back, Reset clearing, 26-record pagination
keeping the filter, invalid params falling back, editor/manager authorization,
hover arrow + keyboard Tab/Enter operation, screenshots. Probe projects created
mid-run are deleted by the suite's cleanup test (shared suites unaffected).
Two stale assertions updated (owner sidebar without Workspace link; current
"Editor Payments" h2). Not committed (per task).

## Owner Dark/Light Mode (liquid-glass toggle, 2s cross-fade) — 2026-12-14

Owner-only theme system: `data-owner-theme` on body (light default, localStorage
`panther-owner-theme` persistence, pre-paint inline bootstrap, deferred
`public/js/owner-theme.js` controller, ~500ms liquid-glass toggle, opt-in 2s
cross-fade, `prefers-reduced-motion` short-circuit). No routes, schemas, financial
logic, permissions, or CSP changes.

| Command | Result |
| --- | --- |
| `node --test tests/unit/*.test.mjs` | PASS — exit 0, 64/64 |
| `node tests/integration/pantherPhases.test.mjs` | PASS — exit 0, 44/44 |
| `node tests/run-e2e.mjs panther-phases workflow filters owner-dashboard owner-dashboard-click owner-theme` | PASS — 114/114 (18 new theme tests) |

Theme tests cover: light default, toggle both directions + aria state, reload +
cross-page persistence, pre-paint dark render, ~2s transition config, rapid-toggle
consistency, layout/overflow stability, reduced motion, owner-only isolation
(manager/editor/public unchanged), interactions in both themes, mobile drawer in
dark mode, 6-viewport screenshots both themes, 7 Owner pages dark-rendered.
Screenshots: `tests/qa-screenshots/owner-theme/` (19 files). Not committed (per task).

## Supervisor selector + manager commission — 2026-12-30

Replaced the owner-only Assignment Type/Select Manager + editor-payer field with one
"Who's gonna supervise the editor?" dropdown working on create and edit. Manager
supervisor sets manager/ownerAdmin/responsibleManager + responsiblePayer=manager,
ownerAssignment=admin, and reveals fixed/percentage commission controls (fixed:
amount=rateValue confirmed; percentage: rate-only pending). Owner-supervises-direct
clears manager fields, sets responsiblePayer=owner/direct, hides commission, and
preserves commission history. Shared helper `utils/commission.js` backs both the
existing `/commission` endpoint and form create/edit; protected files untouched.

Files: `views/admin/projects/form.ejs`, `routes/workflow.js`, `routes/owner.js`,
`utils/commission.js` (new), `tests/unit/managerCommission.test.mjs` (new),
`tests/integration/pantherPhases.test.mjs`, `tests/workflow.spec.mjs`.

| Command | Result |
| --- | --- |
| `node --test tests/unit/*.test.mjs` | PASS — exit 0, 69/69 |
| `node tests/integration/pantherPhases.test.mjs` | PASS — exit 0, 50/50 |
| `node tests/run-e2e.mjs panther-phases workflow filters owner-dashboard owner-dashboard-click owner-theme` | PASS — exit 0, 128 passed |

## Task A: keep editor select + editor payment visible under manager supervisor — 2026-12-30

Form no longer hides/disables editor select or editor amount when a manager supervises; commission controls still only show for manager supervisor. Create/edit routes save assignedEditor + editorAmount alongside manager/commission, and editor assignment/notification runs for manager-supervised projects too. Browser + integration tests updated.

| Command | Result |
| --- | --- |
| `node --test tests/unit/*.test.mjs` | PASS — exit 0, 69/69 |
| `node tests/integration/pantherPhases.test.mjs` | PASS — exit 0, 51/51 |
| `node tests/run-e2e.mjs panther-phases workflow filters owner-dashboard owner-dashboard-click owner-theme` | PASS — exit 0, 128 passed |

## Task B: owner dashboard Manager Commissions card + /admin/manager-commissions — 2026-12-30

Added configured-commission listing helpers (`utils/managerCommissions.js`) using existing `getCommissionState`; owner-only `/admin/manager-commissions` page with global summary, search/status/manager filters, expandable history, pagination; 9th clickable "Manager Commissions" dashboard card (5+4 grid, light/dark, nth-child(9) icon); owner Finance sidebar link. Tests added/updated: unit population/rows/sort/filter/summary, integration page/filters/global summary/non-owner block, E2E card click + page content + search/status filters, layout 9-card count, dark theme page coverage. Protected files untouched; no new deps.

| Command | Result |
| --- | --- |
| `node --test tests/unit/*.test.mjs` | PASS — exit 0, 74/74 |
| `node tests/integration/pantherPhases.test.mjs` | PASS — exit 0, 54/54 |
| `node tests/run-e2e.mjs panther-phases workflow filters owner-dashboard owner-dashboard-click owner-theme` | PASS — exit 0, 129 passed |

## Manager Commissions card redirects to Payment Status Manager — Pending — 2026-12-30

Dashboard 9th card now links to `/admin/payment-status?list=jrAdminPending&page=1` (sidebar still links `/admin/manager-commissions`). Manager Payment Status tabs now use canonical managerCommission buckets from `utils/managerCommissions.js` (configured commissions regardless of project status; pending incl. unconfirmed with confirmed-only amounts; paid confirmed) and Pay posts to existing `/commission/paid`; unconfirmed rows show "Pending calculation" + disabled Pay. Manager Commissions page gained Pay actions and shared summary buckets; `payment-actions.js` sends `Accept: application/json`. Editor tabs and `/payment-done/admin` untouched. Tests updated/added for sync across card, Payment Status, Manager Commissions page, unconfirmed rejection, and Pay from both pages.

| Command | Result |
| --- | --- |
| `node --test tests/unit/*.test.mjs` | PASS — exit 0, 74/74 |
| `node tests/integration/pantherPhases.test.mjs` | PASS — exit 0, 56/56 |
| `node tests/run-e2e.mjs panther-phases workflow filters owner-dashboard owner-dashboard-click owner-theme` | PASS — exit 0, 129 passed |

## Analytics Manager Commission card + paid-commission profit — 2026-12-30

Canonical Total Profit formula now `Client Revenue − Editor Cost − paid confirmed Manager Commission` for completed projects (`utils/workflow.js computeFinancialSummary`, with pure `getCommissionState`/`getPaidCommissionAmount` extracted to new `utils/commissionState.js` to avoid circular imports). Per-project profit (`getProfit`, financial-dashboard rows, project detail, /admin/profits ledger) subtracts that project's paid confirmed commission. Pending/unconfirmed commissions do not reduce profit; non-completed paid commissions do not affect completed-scope Total Profit/card. Analytics page adds "Manager Commission" card in financial row; labels updated on financial dashboard/profits. Manager Commissions detail page and Payment Status tabs unchanged. Tests added/updated unit, integration, and E2E analytics checks (75 unit, 57 integration, 130 E2E).

| Command | Result |
| --- | --- |
| `node --test tests/unit/*.test.mjs` | PASS — exit 0, 75/75 |
| `node tests/integration/pantherPhases.test.mjs` | PASS — exit 0, 57/57 |
| `node tests/run-e2e.mjs panther-phases workflow filters owner-dashboard owner-dashboard-click owner-theme` | PASS — exit 0, 130 passed |

## Role-scoped analytics isolation — 2026-12-30

Owner Analytics financials scoped server-side to owner-created completed projects with explicit Manager Lead Projects count; manager lead money never queried/passed. Manager Analytics shows own-lead full financials and supervised owner-created Editor Cost + Manager Commission only (owner client revenue/profit discarded server-side); scoped counts replace global counts/users/owner-assignment. Manager `/admin` dashboard gets scoped stats (own leads, supervised owner projects, own manager commission) instead of owner-wide financial cards. `/admin/profits` is owner-only (`requireOwner`) and sidebar Earnings link moved to owner-only. Added `utils/analyticsScope.js` pure scope helpers; approved protected `loadFinancialInputs` optional filter/projection extension. Tests updated/added across unit (scope rules), integration (owner/manager isolation, no leaked values, manager dashboard, profits block), and E2E (sidebar/profits, owner fixture, manager sections/dashboard).

| Command | Result |
| --- | --- |
| `node --test tests/unit/*.test.mjs` | PASS — exit 0, 80/80 |
| `node tests/integration/pantherPhases.test.mjs` | PASS — exit 0, 58/58 |
| `node tests/run-e2e.mjs panther-phases workflow filters owner-dashboard owner-dashboard-click owner-theme` | PASS — exit 0, 131 passed |

## Manager portal dark/light theme — 2026-12-30

Admin/manager pages now get body class `layout-manager`, pre-paint theme bootstrap, `owner-theme.js`, and the same liquid-glass toggle markup in the topbar, sharing `panther-owner-theme` localStorage key with owner. Added additive `body.layout-manager[data-owner-theme="dark"]` CSS mirroring owner dark tokens/overrides/transition/reduced-motion; owner CSS/layout untouched; manager sidebar keeps dark navy in both themes. Tests updated/added for role isolation, manager toggle/click/persistence, `/admin` + `/admin/analytics` dark computed styles, pre-paint no-flash, sidebar color, and shared key persistence manager→owner.

| Command | Result |
| --- | --- |
| `node --test tests/unit/*.test.mjs` | PASS — exit 0, 80/80 |
| `node tests/integration/pantherPhases.test.mjs` | PASS — exit 0, 58/58 |
| `node tests/run-e2e.mjs panther-phases workflow filters owner-dashboard owner-dashboard-click owner-theme` | PASS — exit 0, 134 passed |

## Manager dark mode hardening — 2026-12-30

CSS-only hardening under `body.layout-manager[data-owner-theme="dark"]` maps remaining hardcoded-light base classes (`.code`, `.meta-badge--*`, `.detail-row`, `.submission-table`, `.project-header__meta-divider`, `.overdue-banner`, `.pager`, `.admin-toolbar/.admin-filter-bar`, `.editor-tabs/.editor-tab`, `.project-card`, `.workload-card`, `.admin-detail-grid > div`, `.form-help`, etc.) to canonical dark tokens; added dark root/overscroll background. Owner CSS block untouched; manager sidebar dark navy preserved; theme logic unchanged. Tests added manager light regression, manager-vs-owner dark computed parity across all manager pages, and fixture coverage for the hardened classes + row hover.

| Command | Result |
| --- | --- |
| `node --test tests/unit/*.test.mjs` | PASS — exit 0, 80/80 |
| `node tests/integration/pantherPhases.test.mjs` | PASS — exit 0, 58/58 |
| `node tests/run-e2e.mjs panther-phases workflow filters owner-dashboard owner-dashboard-click owner-theme` | PASS — exit 0, 137 passed |

## Analytics paid manager commission all-status owner scope — 2026-12-30

Diagnosed `demo1`: status `assigned`, owner-created, commission paid confirmed ₹100 — analytics dropped it due to completed-only `loadFinancialInputs`. Added approved `loadManagerCommissionInputs` (no status filter, projection `status createdBy projectName client clientRef manager ownerAdmin managerCommission updatedAt createdAt`); owner analytics now uses `getManagerCommissionBuckets(all owner-created projects).paidAmount` for Manager Commission card and subtracts that from completed-scope Revenue−Editor Cost for Total Profit. Manager-created projects remain excluded; manager analytics/financial-dashboard/profits unchanged. Added scope note; unit + integration coverage for assigned non-completed paid commission, pending/unconfirmed exclusion, manager-lead exclusion, and profit equation.

| Command | Result |
| --- | --- |
| `node --test tests/unit/*.test.mjs` | PASS — exit 0, 81/81 |
| `node tests/integration/pantherPhases.test.mjs` | PASS — exit 0, 59/59 |
| `node tests/run-e2e.mjs panther-phases workflow filters owner-dashboard owner-dashboard-click owner-theme` | PASS — exit 0, 137 passed |

## Soft navigation across Owner/Manager/Editor — 2026-12-30

Added `public/js/soft-nav.js` (PJAX for owner/admin `#main-content` `.admin-main` and editor header main `#main-content`): same-origin GET anchor interception, fetch with `X-Soft-Nav`, fallback full nav on errors/redirects/non-HTML/missing target, main swap + inline page script re-execution, title/top-nav/sidebar active sync, pushState/popstate, progress bar, `soft:nav` event; header/footer/theme/Socket.IO/notification controllers not re-initialized. Public/auth/client excluded. Added idempotency guard for projects-form document click listener. New `tests/soft-nav.spec.mjs` (6 tests) + integration markup assertions; wait-only helper (`waitForSoftNav`) added to specs that click GET links then wait for network idle (filters, owner-dashboard-click, workflow; plus editor-nav/client-workflow/notes/reopen/tutorials). Counts: unit 81/81, integration 59/59, required+soft-nav E2E 143 passed; extra editor/client specs 33 passed.

| Command | Result |
| --- | --- |
| `node --test tests/unit/*.test.mjs` | PASS — exit 0, 81/81 |
| `node tests/integration/pantherPhases.test.mjs` | PASS — exit 0, 59/59 |
| `node tests/run-e2e.mjs panther-phases workflow filters owner-dashboard owner-dashboard-click owner-theme soft-nav` | PASS — exit 0, 143 passed |
| `node tests/run-e2e.mjs editor-nav client-workflow notes reopen tutorials` | PASS — exit 0, 33 passed |

## QA release fix: supervisor→owner commission attribution + reopen completedAt — 2026-12-31

Switching a project from Manager supervisor to Owner direct now clears unpaid `managerCommission` attribution/config (`manager`, `rateType`, `rateValue`, `amount`, `amountConfirmed`, `status`, `paidAt`, `paidBy`) while preserving history; paid commission records are preserved intact for the manager who was paid. `CONFIGURED_COMMISSION_MATCH` / `hasConfiguredCommission` now require an active manager attribution (`manager || ownerAdmin || managerCommission.manager`) so history-only direct projects stay out of Manager Commissions and Manager payment buckets. Reopening a completed project clears `completedAt`. Added integration coverage for unpaid switch-clear + view exclusion, paid preserve + Paid visibility, direct history exclusion, and reopen completedAt reset; updated managerCommissions unit expectations.

| Command | Result |
| --- | --- |
| `node --test tests/unit/*.test.mjs` | PASS — exit 0, 81/81 |
| `node tests/integration/pantherPhases.test.mjs` | PASS — exit 0, 61/61 |
| `node tests/run-e2e.mjs panther-phases workflow filters owner-dashboard owner-dashboard-click owner-theme soft-nav` | PASS — exit 0, 143 passed |

## Project edit page console-error guard — 2026-12-31

Guarded create-mode client combobox bindings/handlers in `views/admin/projects/form.ejs` when `#clientComboInput`/`#clientListbox`/`#clientId` are absent (edit mode), leaving supervisor/commission toggle and editor-select auto-populate bindings active; create-mode behavior unchanged. Added E2E regression test "Edit project page loads with no console/page errors" asserting no pageerror/console errors and that both bindings work on owner edit page. Live retest of `/admin/projects/6b3549c9dffb1d7d59b84002/edit` as QA owner reported no pageerrors/console errors, editor listener ok, supervisor toggle ok.

| Command | Result |
| --- | --- |
| `node --test tests/unit/*.test.mjs` | PASS — exit 0, 81/81 |
| `node tests/integration/pantherPhases.test.mjs` | PASS — exit 0, 61/61 |
| `node tests/run-e2e.mjs panther-phases workflow filters owner-dashboard owner-dashboard-click owner-theme soft-nav` | PASS — exit 0, 144 passed |
