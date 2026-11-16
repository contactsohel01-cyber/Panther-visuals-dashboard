# Stage 4 — Server-side Pagination and Rendering

Priority: HIGH. The unbounded lists were the single largest user-visible cost: the
workspace shipped 3.88 MB of HTML and 42,939 DOM nodes for 1,200 projects.

## Page size

`DEFAULT_PAGE_SIZE = 25` (`utils/admin.js`), used by every list. Filters, search terms,
sort mode, tab and page all round-trip through the query string, so every page is
bookmarkable, shareable and reload-safe. `pageHref()` rebuilds links from the active
filters, so navigating never drops a filter; `paginate()` clamps out-of-range pages.

Nothing is removed from the interface: each page shows a `Page X of Y · N total` control,
and the harness verifies that the union of all pages equals the full result set.

## `/admin/workspace`

| before | after |
|---|---|
| three panels rendered simultaneously, every project in all of them | only the active tab's page is rendered |
| 3,876,443 B HTML, 42,939 DOM nodes | 148,312 B raw / **7,006 B compressed**, **1,281 DOM nodes** |
| tabs were `<button>`s that toggled hidden panels | tabs are `<a>`s to `?tab=…`, keeping filters |
| filters/sort ran client-side over the rendered cards | filters run in MongoDB; selects submit the form |
| per-card editor `<select>` for every card | unchanged markup, but only for the 25 visible cards |
| completed tab re-sorted by `completedAt` in JS | `sort=completed` (default on that tab) preserves it |

The due-date sorts preserve the previous "no deadline last" behaviour with a computed
`__dueMissing` sort key; `{priority:-1}` remains the default order for the other tabs, which
is the order those panels always opened in. `$lookup` resolves editor and client names
instead of `populate`, which also removes two round trips.

Assign, update, continue, complete, payment and delete actions are untouched: same forms,
same endpoints, same client-side confirmation and error handling.

## `/admin/projects`

* Server-side pagination with a stable sort (`priority`, `createdAt`, `_id`).
* Search moved from a JavaScript post-filter to the query (project name, client name,
  editor name, hex id), so the count and the pages agree.
* Chips (unassigned/active/review/completed) still come from the global counts aggregation.
* 1,044,620 B → 31,089 B raw / **3,874 B** compressed; 20,516 → **543** DOM nodes.

## `/editor/projects`

* One tab per request (`?tab=assigned|ongoing|completed`), tabs rendered as links with
  total counts.
* The "Accept Project" flow and its optimistic card removal are unchanged.
* 98,390 B → 32,195 B raw / **3,636 B** compressed; 1,829 → **504** DOM nodes.

## `/admin/profits`

* Ledger paginated 25 rows/page, sorted by the same four modes as before.
* Search, editor and paid-date filters now run in MongoDB with the original semantics:
  whitespace-separated search terms are ANDed; the date range only narrows rows that have
  a paid date at all (rows without one always pass); "oldest" keeps unpaid rows last.
* Highest/lowest earning project still describe the **whole** ledger (computed in the same
  aggregation via `$facet`), not the current page.
* Summary totals still come from `computeFinancialSummary` over projected inputs.
* 220,136 B → 30,008 B raw / **4,387 B** compressed.

## `/admin/editor-payments`

* Each editor card renders at most 10 pending projects inline (the panel is collapsed by
  default, so those rows were previously shipped unseen) and links to a focused,
  paginated view of that editor (`?editor=<id>`).
* Per-editor aggregates (`completedCount`, `pendingAmount`, `pendingCount`, `lastPaidAt`)
  are unchanged and still computed by `computeEditorPayments`.
* 135,299 B → 84,380 B raw / **6,062 B** compressed. The remaining size is the per-editor
  summary cards themselves.

## `/admin/payment-status`

* Four full tables became four tabs; one list is rendered per request
  (`?list=jrAdminPending|jrAdminPaid|editorPending|editorPaid`), each paginated.
* All four counts remain visible in the tab labels and the metric cards; totals
  (`paidThisMonth`, `outstandingAmount`) are still global.
* 80,461 B → 21,801 B raw / **3,079 B** compressed.

## Result

| page | HTML before | HTML after | compressed | DOM before | DOM after |
|---|---:|---:|---:|---:|---:|
| `/admin/workspace` | 3,876,443 | 148,312 | **7,006** | 42,939 | **1,281** |
| `/admin/projects` | 1,044,620 | 31,089 | **3,874** | 20,516 | **543** |
| `/admin/profits` | 220,136 | 30,008 | **4,387** | — | — |
| `/admin/editor-payments` | 135,299 | 84,380 | **6,062** | — | — |
| `/admin/payment-status` | 80,461 | 21,801 | **3,079** | — | — |
| `/editor/projects` | 98,390 | 32,195 | **3,636** | 1,829 | **504** |

## Tests added for this stage

* `tests/unit/pagination.test.mjs` — page parsing, clamping, link building, regex escaping.
* `tests/filters.spec.mjs` — server-side search (projects, ledger), workspace priority and
  unassigned filters, tab links preserving filters, payment-status tabs, editor tab
  addressability.
* `tests/workflow.spec.mjs` — two existing tests were adapted to the one-tab-at-a-time
  editor list (they previously relied on hidden panels being present in the DOM). Their
  assertions are unchanged in strength; one of them was the suite's only pre-existing
  failure and now passes.

## Files touched

`utils/admin.js`, `routes/admin.js`, `routes/workflow.js`, `routes/owner.js`,
`views/admin/workspace.ejs`, `views/admin/projects/index.ejs`,
`views/admin/profits.ejs`, `views/admin/editor-payments.ejs`,
`views/admin/payment-status.ejs`, `views/editor/projects/index.ejs`,
`views/partials/pagination.ejs` (new), `public/styles.css`, `tests/*`.
