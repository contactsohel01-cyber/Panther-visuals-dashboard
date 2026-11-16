# Data Integrity Report

No document was created, updated or deleted in any real database during this mission.
Every measurement ran against an isolated, disposable in-memory MongoDB seeded with
synthetic data; the harness never reads `.env`, never accepts a remote URI, and exposes no
code path that writes to production.

## 1. Schema, enums and workflow — unchanged

| artefact | change |
|---|---|
| `models/Project.js` (status enum, timeline actions enum, indexes) | none |
| `models/Notification.js` (type enum, indexes, TTL) | none |
| `models/User.js`, `models/Client.js` | none |
| `utils/workflow.js` transitions (`TRANSITIONS`, `canTransition`, `getTimelineAction`) | none |
| permission middleware (`requireAuth`, `requireAdmin`, `requireEditor`, `requireDb`) | none |
| session/cookie configuration | none |

New notification `type` values and new timeline actions were not introduced, so the enum
trap described in `AGENTS.md` cannot be triggered by this work.

## 2. Financial equivalence

`computeFinancialSummary`, `getClientAmount`, `getEditorAmount`, `getProfit` and
`isPayoutPaid` are the same functions as before; nothing was re-implemented in the database.
What changed is the *input*: `/admin`, `/admin/profits` and `/admin/analytics` now pass a
query projection (`status`, `editorAmount`, `payment`) restricted to completed projects
instead of whole documents.

Why this is exact:

* the same function receives the same field values;
* the same documents are selected (`status: "completed"`), matching the internal skip;
* natural document order — and therefore floating-point addition order — is unchanged
  (no sort was added to these queries).

A database-side `$sum` was explicitly rejected for money because it changes summation order.

### Evidence

`tests/unit/dashboardAggregates.test.mjs`:
`computeFinancialSummary(await loadFinancialInputs(Project))` deep-equals
`computeFinancialSummary(allCompletedDocuments)` on a dataset containing legacy shapes:
`payment.clientAmount = 0` with `payment.amount` set, `editorAmount = 0` with
`payment.editorAmount` set, completed projects with **no** payout subdocument, and a
document with no status at all.

Hand-checked expected values from that fixture (4 completed projects):

| figure | expected | actual |
|---|---:|---:|
| total client amount | 14,000 | 14,000 |
| total editor amount | 5,500 | 5,500 |
| total profit | 8,500 | 8,500 |
| pending editor payment | 3,000 | 3,000 |
| payments made | 2,500 | 2,500 |
| paid count | 1 | 1 |

The harness also asserts, at 1,200 projects, that the rendered `/admin/profits` page
contains the same client revenue and profit that `computeFinancialSummary` computes
directly from the collection — every run (`integrity` check 5).

## 3. Counts and dashboard metrics equivalence

The replacement aggregates were validated against the exact implementations they replaced,
not against a re-statement of the requirements:

| helper | oracle used in the test |
|---|---|
| `getDashboardCounts(model, filter)` | the previous in-memory loop over `getDashboardGroup`, including `total` counting documents with an unknown/missing status |
| `getDashboardSnapshot` | the previous `countDocuments` predicates: projects today, each status, waiting payment, paid, overdue |
| `getEditorWorkload` | the previous four queries per editor (`activeCount`, `workingCount`, `pendingPayment`, earliest upcoming deadline) |

One genuine bug was found and fixed this way: aggregation comparisons treat a missing
`dueDate` as "less than now", so the first draft counted 8 overdue projects where the query
semantics produce 1. The fix guards the comparison with `$type: "date"`.

## 4. Reachability after pagination

Pagination must not hide records. Verified at 1,200 projects in every harness run:

| check | result |
|---|---|
| counts API equals an independent in-memory count | PASS |
| `/admin/projects`: union of all pages equals the collection (1,200 ids, no duplicates) | PASS |
| `/admin/workspace` tab `my`: pages cover every pending/assigned project | PASS |
| `/admin/workspace` tab `ongoing`: pages cover every ongoing/submitted project | PASS |
| `/admin/workspace` tab `completed`: pages cover every completed project | PASS |
| workspace priority filter returns only matching projects (no leakage) | PASS |
| profits page revenue/profit equals `computeFinancialSummary` | PASS |
| notification API contract intact for the repaired client | PASS |

Total: **12/12 checks pass** (`node .../run.mjs --verify`).

## 5. Behaviour deliberately preserved

| behaviour | preserved how |
|---|---|
| editor sees only their own projects | `assignedEditor: req.user._id` unchanged, plus tab status filter |
| owner/admin gates on every admin route | router-level middleware untouched |
| notification scoping (recipient or role) | endpoints untouched; the new client consumes them as-is |
| workflow transitions and their audit entries | handlers untouched; only the surrounding count query changed |
| payment marking (admin/editor) | untouched |
| `clientAmount`/`editorAmount` legacy fallbacks | same functions, projected inputs |
| completed-tab ordering in the workspace | new `sort=completed` default reproduces `completedAt` descending |
| "no deadline last" ordering for due-date sorts | `__dueMissing` sort key replicates the client-side comparator |

## 6. Known residual risks

1. **Profits date filter timezone.** The previous client-side filter parsed the paid date in
   the browser's local timezone; the server now builds the range from `new Date("YYYY-MM-DD")`
   (UTC midnight). For IST users a payment made between 00:00 and 05:30 IST can fall on the
   boundary. Documented rather than silently ignored; if this matters, the fix is to build
   the range with `startOfIstDay()`, which already exists in `utils/admin.js`.
2. **`data-type` attributes removed** from workspace cards. Nothing else in the codebase
   reads them; one test that did has been rewritten to assert the rendered count instead.
3. **`/admin/editor-payments` still loads all completed projects** to compute per-editor
   aggregates. Rendering is bounded (10 inline rows per card plus a paginated focused view),
   but the query itself is not. A future aggregation-based version should preserve
   `computeEditorPayments` semantics exactly.
