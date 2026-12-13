# Owner Dashboard Redesign Report — `/admin` vs Reference

Date: 2026-12-14. No commit, no push, no reset (per task). Existing user changes preserved.

## 1. Root cause of previous failures

The 12-14 session's own history already records the structural defects it fixed
(three independent sidebar offsets, orphan metric cards, `256px` magic number repeated).
Verification of the live `/admin` render found three remaining reference gaps:

| Defect | Actual cause | File | Corrective action |
|---|---|---|---|
| Metric cards in 3-col rows with orphans at 1024px | `@media (max-width: 1439px)` flattened both metric groups to `auto-fit minmax(190px,1fr)` | `public/styles.css` | Fold moved to `max-width: 1023px`; 5-col + 4-col hold at ≥1024px |
| Sidebar 256px wide (ref ≈156px at 1024) with Workspace link + no inline nav at 1024 | Fixed `--owner-sidebar-w: 256px`; owner showed the shared Workspace link; nav collapsed to overlay below 1176px | `public/styles.css`, `views/admin/partials/sidebar.ejs` | Width → `clamp(160px, 15vw, 248px)`; Workspace link hidden for owner only; inline nav restored for 1024–1176px |
| "Payment Status" wrapped to two lines; metric labels oversized at 5-col density | 14px sidebar links; 12px metric labels | `public/styles.css` | Owner sidebar links 13px + ellipsis guard; metric labels 11px |
| Geometry test compared sidebar top to navbar box height incl. 1px border | Test artifact, not a layout defect (64 vs 65) | `tests/owner-dashboard.spec.mjs` | 1px tolerance with documented rationale |

The layout model itself (navbar spans viewport, sidebar fixed below it, content
offset once via `--owner-sidebar-w`) was verified sound and kept.

## 2. Files inspected

`views/admin/dashboard.ejs`, `views/admin/workspace.ejs`,
`views/admin/partials/{layout-start,layout-end,sidebar}.ejs`,
`views/partials/{header,footer}.ejs`, `public/styles.css` (tokens, topbar,
`.admin-shell`, metrics, overdue, workload, all owner `@media` blocks),
`routes/admin.js` (`GET /` data + `activeSection`), `middleware/{requireDb,auth}.js`,
`models/Notification.js` (enum), `tests/{run-e2e,filters,workflow}.mjs`,
`tests/e2e/panther-phases.spec.mjs`, `tests/setup/seed.mjs`,
`config/playwright.config.mjs`, `package.json`.

## 3. Files modified / created / deleted

- Modified: `public/styles.css` (owner layer only — grid breakpoint, sidebar width
  var, 1024–1176 inline-nav block, 13px sidebar links, 11px metric labels).
- Modified: `views/admin/partials/sidebar.ejs` (Workspace link hidden for
  `role === "owner"` only; URLs, icons, all other conditionals untouched).
- Modified: `tests/workflow.spec.mjs` (owner-sidebar assertion updated to the
  approved reference behavior), `tests/e2e/panther-phases.spec.mjs` (stale
  "Editor Payments — By Editor" h1 assertion → current "Editor Payments" h2,
  committed copy change from an earlier session).
- Created: `tests/owner-dashboard.spec.mjs` (12 visual-regression tests),
  `tests/qa-screenshots/owner-dashboard/dashboard-{1920,1440,1280,1024,768,390}.png`.
- Deleted: temp harness `owner-dash.tmp.mjs` after the runs (results below).
- Not touched: routes, models, middleware, queries, schemas, financial math,
  permissions, forms, Editor/Manager/Client pages, Workspace page, auth.

## 4. Visual changes (all data-driven, no hardcoded numbers)

- Sidebar `clamp(160px, 15vw, 248px)` — 160 / 192 / 216 / 248px at 1024–1920.
- Owner sidebar: WORKSPACE group starts with Dashboard (active blue), no
  Workspace entry, no duplicated brand lockup.
- Topbar inline (Dashboard + Projects links, bell with live badge, owner name +
  avatar, Logout) at ≥1024px; overlay menu + drawer below.
- Metrics: 8 project cards in 5+3 rows, 4 editor cards in one row, icon chips,
  colored values; overdue banner only from real overdue data.
- Workload 2-col mini-grid + deadlines panel; activity, notifications, recent
  projects table unchanged below.

## 5. Playwright evidence

`tests/qa-screenshots/owner-dashboard/`: 1920, 1440, 1280, 1024, 768, 390.
Seeded fixtures render the reference arrangement at 1024 (5+3, 4-col, banner,
workload + deadlines); 768 stacks panels; 390 single-column with working drawer.

## 6. Viewports tested (live Chromium, zero overflow everywhere)

1920×1080, 1440×900, 1280×800, 1024×768, 768×1024, 390×844 — HTTP 200,
`scrollWidth` overflow 0px, sidebar right edge ≤ content left edge, sidebar top
within 1px of navbar bottom (border), drawer off-canvas closed at ≤1023 and
opens/closes via toggle + Escape.

## 7–8. Unit / integration results

- `node --test tests/unit/*.test.mjs` → 64/64, exit 0.
- `node tests/integration/pantherPhases.test.mjs` → 44/44, exit 0.

## 9. Playwright pass/fail

`tests/run-e2e.mjs` with `panther-phases` + `workflow` + `filters` +
`owner-dashboard` → **82 passed, 0 failed**. Two pre-existing/stale assertions
were updated (see table; app code for those behaviors unchanged).

## 10. Console errors / failed requests

0 console errors and 0 failed requests on `/admin` at all six viewports
(enforced as assertions in the new spec).

## 11. Remaining visual differences

- Owner topbar shows the account name as text + avatar instead of an "Owner ⌄"
  dropdown (a dropdown would need new functionality; skipped per scope).
- Bell shows a live count badge when unread notifications exist rather than a
  plain red dot (real data preserved over decoration).
- Metric labels wrap to two lines at 1024 ("Pending Assignment") — same as the
  reference, which also wraps long labels.

## 12. Unrelated roles/pages preserved

- Manager (`role=admin`) keeps Workspace/Earnings/Editor Payments/All Users and
  no owner links (spec-asserted); editor gets no `layout-owner` and is redirected
  off `/admin`/`/admin/managers`; editor/public pages contain no admin theme.
- Workspace, Financials, Payment Status, auth, and all backend logic untouched.
