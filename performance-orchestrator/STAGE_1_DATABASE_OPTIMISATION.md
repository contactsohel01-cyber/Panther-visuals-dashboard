# Stage 1 — Database Query Optimisation

Priority: CRITICAL. Every change below reuses existing helpers and preserves the
`DASHBOARD_GROUPS` / financial semantics that were recorded as invariants in
`PERFORMANCE_BASELINE.md`.

## What changed

### 1. Counts are computed by MongoDB, not by loading the collection

`utils/workflow.js`'s `getDashboardCounts(projects)` used to receive an array of every
project document. It now takes the model and an optional filter and aggregates:

```js
ProjectModel.aggregate([{ $match: filter }, { $group: { _id: "$status", count: { $sum: 1 } } }])
```

The bucket mapping still comes from `getDashboardGroup()`/`DASHBOARD_GROUPS`, and the
empty-shape and accumulation logic is shared (`emptyDashboardCounts`,
`accumulateStatusCount`) so there is exactly one definition of a bucket. Unknown and
missing statuses increment `total` only, exactly as before.

Call sites converted (all of them — no in-memory variant remains):

| file | call site |
|---|---|
| `routes/workflow.js` | project-created broadcast, `/admin/projects` chips, transition broadcast, delete broadcast, `/api/projects/counts`, `/api/editor/projects/counts` |
| `routes/admin.js` | workspace assign broadcast |
| `routes/owner.js` | `/analytics` |

`/api/projects/counts` went from **68.4 ms / 2 queries returning 115 bytes** to
**2.4 ms** because it no longer loads 1,200 documents to count them.

### 2. Dashboard counters in one pass

New `getDashboardSnapshot(ProjectModel, { istStart, now, withFinancials })` replaces the
eight `countDocuments` calls, four editor-availability counts and the extra full-collection
load. One `$group` produces per-status totals plus today/overdue/payout splits, and an
optional `$facet` returns the projected financial inputs.

Aggregation comparisons do not treat a missing field the same way a query filter does, so
dates are guarded with `$type: "date"` — a missing `dueDate` is neither "today" nor
"overdue", matching `$gte`/`$lt` semantics in `find()`. This was caught by the parity test
(a first draft counted 8 overdue projects instead of 1).

### 3. Editor workload N+1 removed

`getEditorWorkload(ProjectModel, { now })` replaces 4 queries × 12 editors (48 statements)
with one aggregation containing two branches: per-editor counters, and the earliest
upcoming deadline per editor (`$sort` + `$group`/`$first`, which is the same result as the
previous `findOne().sort({dueDate:1})`).

### 4. Financial summary reuses the existing maths on a projection

`loadFinancialInputs(ProjectModel)` loads **only the fields `computeFinancialSummary`
reads** (`status`, `editorAmount`, `payment`) and only for completed projects. The money is
still summed by the single existing JavaScript implementation, in the same document order,
so totals are bit-for-bit identical — including the `||` fallbacks for legacy
`payment.amount` / `payment.editorAmount`. A database-side `$sum` was rejected: it changes
floating-point summation order, which is not acceptable for a ledger.

### 5. `/admin/analytics` no longer loads every project

`routes/owner.js` now issues one counts aggregation, one `$group` by `ownerAssignment`, the
projected financial inputs, and the users query — in parallel. 73.7 ms → 5.3 ms.
`ownerProjects` is derived from `direct + admin`, which is exactly what
`allProjects.filter(p => p.ownerAssignment)` counted (the enum only allows those two
truthy values).

### 6. Duplicate statement removed from `/admin/projects`

The list handler loaded the collection twice (once for rows, once for chips). The second
load is gone; chips come from the counts aggregation.

## Result

| metric | before | after |
|---|---:|---:|
| `GET /admin` median | 127.6 ms | **13.6 ms** |
| `GET /admin` MongoDB statements | **73** | **7** |
| `GET /admin` summed query time | 688.4 ms | 32.6 ms |
| `GET /api/projects/counts` | 68.4 ms | **2.4 ms** |
| `GET /admin/analytics` | 73.7 ms | **5.3 ms** |

## Equivalence evidence

`tests/unit/dashboardAggregates.test.mjs` seeds documents with legacy shapes (missing
payout subdocuments, `clientAmount: 0` with `amount` set, `editorAmount: 0` with
`payment.editorAmount` set, missing `dueDate`, missing `status`, unassigned and inactive
editors) and asserts:

* `getDashboardCounts` equals the previous in-memory implementation, including `total`
  for documents with no status;
* `getDashboardSnapshot` equals the previous `countDocuments` predicates one for one
  (today, each status, waiting payment, paid, overdue);
* `getEditorWorkload` equals the previous four-queries-per-editor result for every editor,
  including the `null` deadline case;
* `computeFinancialSummary(await loadFinancialInputs(Project))` deep-equals
  `computeFinancialSummary(allCompletedDocuments)`, with hand-checked totals.

## Files touched

`utils/workflow.js`, `routes/admin.js`, `routes/workflow.js`, `routes/owner.js`,
`tests/unit/dashboardAggregates.test.mjs`.

## What was deliberately not done

* No index changes (see `STAGE_5_INDEX_RECOMMENDATIONS.md`).
* No schema or enum changes.
* No `$sum` for money.
* `updateEditorAvailability` keeps its two queries — it runs on write paths only and its
  result feeds assignment rules; rewriting it was not justified by measurement.
