# Stage 6 — Integration and Regression Report

## Suites

| suite | command | result |
|---|---|---|
| Unit | `node --test tests/unit/*.test.mjs` | **36 / 36 pass** (baseline: 30 / 30) |
| Playwright | `bash tests/run.sh` (seeds an isolated Mongo on :7890) | **98 / 98 pass** (baseline: 89 pass, 1 fail) |
| Harness integrity | `node performance-orchestrator/harness/run.mjs --projects 1200 --verify` | **12 / 12 checks pass** |

The single pre-existing failure (`Project Drive Links › Editor can view both links
(read-only)`) now **passes**. It was not skipped or relaxed: it looked for a project card
that lived in an inactive, hidden tab panel, so its click target was never visible. The test
now opens the tab that holds the project, which is exactly what a user does. Its assertions
are unchanged.

## New tests

### `tests/unit/dashboardAggregates.test.mjs` (2 tests)

Differential tests for the aggregation helpers, described in `DATA_INTEGRITY_REPORT.md`.
Includes legacy documents written through the raw driver (bypassing schema defaults) so the
"missing payout subdocument" and "zero amount with legacy fallback" cases are real.

### `tests/unit/pagination.test.mjs` (4 tests)

`parsePage` fallbacks; `paginate` clamping at both ends and for an empty set; `pageHref`
filter preservation and page replacement; `escapeRegex` producing a safe literal.

### `tests/filters.spec.mjs` (8 tests)

Server-side filtering and pagination, end to end:

1. `/admin/projects?q=Direct` renders exactly one row.
2. `filter`/`type` values survive in the form and the pager link.
3. Workspace priority filter renders only cards with that priority.
4. Workspace tab links keep the active filters and render only the requested panel.
5. Workspace `editor=unassigned` renders only unassigned cards.
6. Payment-status tabs exist (or the empty state renders) and switch lists.
7. `/editor/projects?tab=completed` renders only that panel and highlights its tab.
8. `/admin/profits?q=Paid` narrows the ledger on the server.

## Role coverage exercised by the suite

| role | coverage |
|---|---|
| owner | login, workspace, dashboard, analytics, payment status, payment actions |
| admin | full project CRUD, transitions, submission review, payments, editors, clients, users, profits, notifications |
| editor | own projects (all tabs), accept, submit, feedback, reopen, earnings, assets, profile, UPI |
| client | login, `/projects` view |
| inactive editor | blocked at login |

## Permission regression checks

The suite's `Permission Enforcement` block asserts an editor is redirected away from
`/admin` and `/admin/workspace`, and it passed both before and after. No middleware,
gate, ownership check or session setting was modified in this work.

## API contract checks

| endpoint | assertion | result |
|---|---|---|
| `GET /api/notifications` | `{ notifications: [...] }` | pass |
| `GET /api/notifications/unread-count` | `{ count: number }` | pass |
| `GET /api/projects/counts` | identical object to the independent count | pass |
| `POST /transitions`, `/accept`, `/submit`, `/payment-done/*`, `/workspace/assign` | unchanged handlers, exercised by existing specs | pass |

## Responsive / layout checks

The templates keep the same classes, card markup and action buttons. Changes are limited to
which subset of records is rendered and how the filter controls submit. `public/styles.css`
gained a `.pager` block and `display:inline-block; text-decoration:none` on `.editor-tab`
so the tab anchors match the previous buttons. The Playwright suite renders at the default
1440×900 viewport; the existing mobile media queries were untouched.

## Manual verification performed

* Chromium cold-cache pass over `/`, `/login`, `/admin`, `/admin/workspace`,
  `/admin/projects`, `/admin/analytics`, a project detail, `/editor/projects` and an editor
  project detail: zero 4xx, zero console errors introduced by the changes.
* Every list page paged through to its last page in the harness, with the union of ids
  compared to the database.
* Notification bell: the script loads, registers the socket rooms, fetches the unread count
  and renders the dropdown from the real API.

## Not verified (documented limitations)

* No production URL, credentials or deployment configuration exists in the repository, so
  no production smoke test was possible. Deployment steps are in
  `PRODUCTION_DEPLOYMENT_CHECKLIST.md`.
* INP/CLS under throttled mobile conditions were not measured.
* File upload via Cloudinary was not exercised end to end (no credentials); the upload
  handlers were not modified.
