# Stage 5 — Index Recommendations

**Status: proposals only. No index was created, dropped or modified in this work** — not
in production, not in the schema files, not in the isolate beyond `explain()` reads. The
existing `models/Project.js` index declarations are untouched. Applying any of the
following requires explicit human approval (see `PRODUCTION_DEPLOYMENT_CHECKLIST.md`).

## Evidence

`explain("executionStats")` on the isolated database with 1,200 projects, 12 editors and
300 notifications (identical probes in every harness run):

| # | query | plan | docs examined | keys | returned |
|---|---|---|---:|---:|---:|
| 1 | dashboard top-10, `sort({priority:-1, createdAt:-1}).limit(10)` | **SORT → COLLSCAN** | 1,200 | 0 | 10 |
| 2 | `/admin/projects` default order, same sort, paginated | **SORT → COLLSCAN** | 1,200 | 0 | page |
| 3 | `{createdAt: {$gte: startOfDay}}` (projects today) | **COLLSCAN** | 1,200 | 0 | 3 |
| 4 | upcoming deadlines `{dueDate:{$gte:now,$ne:null},status:{$nin:[completed]}}` sort dueDate | SORT → FETCH → IXSCAN | 960 | 961 | 5 |
| 5 | overdue `{dueDate:{$lt:now,$ne:null},status:{$nin:[completed]}}` | FETCH → IXSCAN | 960 | 961 | 270 |
| 6 | `{status:"completed"}` counts | FETCH → IXSCAN | 240 | 240 | 240 |
| 7 | `{status:"completed","payment.editor.status":"pending"}` | FETCH → IXSCAN | 240 | 240 | 120 |
| 8 | project detail `Notifications.find({project})` | **COLLSCAN** | 300 | 0 | 1 |
| 9 | `User.find({role:"editor"})` | **COLLSCAN** | 14 | 0 | 12 |
| 10 | `{role,availability,isActive}` available editors | **COLLSCAN** | 14 | 0 | 8 |
| 11 | editor's own projects `{assignedEditor}` | FETCH → IXSCAN | 80 | 80 | 80 |
| 12 | `{status:"ongoing"}` sorted by `createdAt` | SORT → FETCH → IXSCAN | 240 | 240 | 240 |

Existing indexes on `projects`: `{status:1}`, `{assignedEditor:1,status:1}`,
`{priority:1,createdAt:-1}`, `{type:1,status:1}`, `{field:1,status:1}`,
`{field:1,assignedEditor:1}`. Notifications: `{recipient:1,read:1,createdAt:-1}` plus a
90-day TTL on `createdAt`. Users: only the unique `email`.

The important mismatches:

* **`{priority:1, createdAt:-1}` cannot serve a `{priority:-1, createdAt:-1}` sort.** A
  reverse scan yields `{priority:-1, createdAt:1}`, so MongoDB falls back to an in-memory
  sort over a collection scan for the two most-visited admin pages.
* Due-date queries use a `status` index and then sort in memory (blocking sort, bounded by
  100 MB; fine at 1,200 docs, not at 100,000).
* Notification and user lookups have no supporting index at all.

## Proposals

Ordered by benefit per unit of write overhead. Names follow MongoDB's default naming so a
rollback is a `dropIndex` on the same key.

| # | collection | index | serves | expected plan change |
|---|---|---|---|---|
| 1 | `projects` | `{ priority: -1, createdAt: -1 }` | probes 1, 2 (dashboard top-10, project list default sort) | `SORT + COLLSCAN` → `IXSCAN` + `LIMIT`, keys ≈ 10 |
| 2 | `projects` | `{ status: 1, createdAt: -1 }` | probe 12 and `/admin/projects?filter=…` sorted list | `SORT + IXSCAN` → `IXSCAN`, no blocking sort |
| 3 | `projects` | `{ status: 1, dueDate: 1 }` | probes 4, 5 (upcoming + overdue) | sort served by index; `docsExamined` drops from 960 to the matching rows |
| 4 | `notifications` | `{ project: 1, createdAt: -1 }` | probe 8 (project detail) | `COLLSCAN 300` → `IXSCAN` |
| 5 | `users` | `{ role: 1, isActive: 1, availability: 1 }` | probes 9, 10 (dashboard editors, availability counts) | `COLLSCAN` → `IXSCAN` (matters once editors number in the hundreds) |
| 6 | `projects` | `{ dueDate: 1 }` | overdue/upcoming range scans that are not status-scoped | `COLLSCAN` → `IXSCAN` |

### Replacement, not addition

`{priority:1, createdAt:-1}` becomes redundant once proposal 1 exists.** It has the same
keys in a different direction and cannot serve the descending sort, so keeping both costs
write throughput for no read benefit. Recommended sequence: create proposal 1, verify with
`explain`, then drop `priority_1_createdAt_-1`.

## Write-cost analysis

`projects` is written on create, assignment, status transition and payment. Each additional
index adds one B-tree insert/update per write — negligible at this volume, and all six
proposals are read-path indexes on fields that already change. `notifications` is
append-heavy (with a TTL reaper); one extra index there is the cheapest item on the list.

## Migration plan (production, requires approval)

```js
// Run once, outside a request path, during a low-traffic window.
// Each statement is independent and safe to interrupt/retry.
db.projects.createIndex({ priority: -1, createdAt: -1 }, { background: true, name: "priority_-1_createdAt_-1" });
db.projects.createIndex({ status: 1, createdAt: -1 },  { background: true, name: "status_1_createdAt_-1" });
db.projects.createIndex({ status: 1, dueDate: 1 },     { background: true, name: "status_1_dueDate_1" });
db.projects.createIndex({ dueDate: 1 },                { background: true, name: "dueDate_1" });
db.notifications.createIndex({ project: 1, createdAt: -1 }, { background: true, name: "project_1_createdAt_-1" });
db.users.createIndex({ role: 1, isActive: 1, availability: 1 }, { background: true, name: "role_1_isActive_1_availability_1" });
```

Rules for whoever applies them:

1. Take a snapshot/backup first, as for any index build.
2. Apply one index at a time; record `db.collection.stats().indexSizes` before and after.
3. Verify each with `explain("executionStats")` on the real data: the `winningPlan` should
   move from `SORT`/`COLLSCAN` to `IXSCAN`, and `totalDocsExamined` should fall toward
   `nReturned`.
4. Only then drop `priority_1_createdAt_-1`, after confirming no `$hint` or query planner
   cache depends on it (nothing in the codebase hints).
5. Mongoose `autoIndex` must **not** be relied on for this: the schema file has not been
   changed, deliberately, so application restarts do not silently build indexes in
   production.

## Verification recipe (safe, read-only)

```js
db.projects.find({}).sort({ priority: -1, createdAt: -1 }).limit(10).explain("executionStats")
// before: SORT -> COLLSCAN, totalDocsExamined = collection size
// after:  IXSCAN, totalDocsExamined ~ 10, totalKeysExamined ~ 10
```

## What this does not fix

Indexes do not reduce transferred bytes, DOM size or round trips. The Stage 1–4 changes
already remove those costs; indexes only make the remaining scans sub-linear as data grows.
