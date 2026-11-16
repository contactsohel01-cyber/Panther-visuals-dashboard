# Performance Baseline

Recorded before any application code was modified.

| Item | Value |
|---|---|
| Branch created from | `main` @ `3cbd696` ("dual drive link fixed") |
| Feature branch | `performance/autonomous-optimisation` |
| Working tree before starting | clean apart from the untracked `PANTHERVISUALS_PERFORMANCE_ROOT_CAUSE_REPORT.md` (kept, not modified) |
| Node | v22.23.1 |
| Database | in-memory MongoDB 8.2.6 (`mongodb-memory-server`, binary already cached in `node_modules/.cache`) |
| Production touched | **no** — no remote URI, no `.env` read, no deployment target exists in the repo |

## How the baseline was produced

The harness at `performance-orchestrator/harness/run.mjs` boots the real, unmodified
`server.js` against an isolated MongoDB, seeds a deterministic dataset, logs in with
real sessions, and measures:

* median wall time over 5 keep-alive requests (1 warm-up discarded) — server compute
* MongoDB statements per request (instrumented on `Query.prototype.exec` and
  `Aggregate.prototype.exec`)
* summed query execution time and EJS render time per request
* uncompressed bytes (raw socket, `accept-encoding: identity`) and wire bytes
  (`accept-encoding: gzip, deflate, br`, no client-side inflation)
* `explain("executionStats")` for the twelve query shapes the app depends on
* optional Chromium paint metrics via Playwright

Reproduce:

```bash
node performance-orchestrator/harness/run.mjs --label baseline-1200 --projects 1200 --browser
```

Dataset (`harness/seed.mjs`): 1,200 projects, 12 editors, 20 clients, 300 notifications.
Every project carries 6 activity-timeline entries, 1–3 submissions, 0–2 feedback entries,
all five statuses, four priorities, mixed admin/editor payout states, and due dates
spread around "now" so overdue and upcoming lists are both populated.

## Baseline results — 1,200 projects (local, loopback, `NODE_ENV` unset)

| page | median ms | queries | summed query ms | EJS ms | bytes |
|---|---:|---:|---:|---:|---:|
| `/admin` | 127.6 | **73** | 688.4 | 6.9 | 33,168 |
| `/admin/workspace` | 203.3 | 6 | 116.5 | 88.6 | **3,876,443** |
| `/admin/projects` | 209.8 | 6 | 210.8 | 24.1 | **1,044,620** |
| `/admin/analytics` | 73.7 | 3 | 70.2 | 1.0 | 8,954 |
| `/admin/profits` | 60.8 | 6 | 50.8 | 5.4 | 220,136 |
| `/admin/editor-payments` | 43.0 | 4 | 26.4 | 19.0 | 135,299 |
| `/admin/payment-status` | 49.9 | 4 | 35.8 | 3.9 | 80,461 |
| `/editor/projects` | 12.5 | 3 | 11.2 | 2.7 | 98,390 |
| `/api/projects/counts` | 68.4 | 2 | 68.8 | 0 | 115 |

Reference measurements at the same scale:

* `Project.find().lean()` alone: **72.1 ms** for 1,200 documents.
* Every admin page and every write path executed it at least once.
* `/admin` issued 45 `countDocuments` + 12×4 workload queries (48) = 93 % of its statements.
* No response was compressed (`Content-Encoding: none`) except Socket.IO's own asset.

### Baseline browser (cold cache, loopback Chromium, 1440×900)

| page | TTFB | FCP | LCP | load | requests | transferred | DOM nodes | 4xx |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| `/` | 8 | 172 | 172 | 138 | 6 | 1,231,324 | 54 | 404 `/js/notification-manager.js` |
| `/login` | 3 | 136 | 136 | 54 | 6 | 1,231,094 | 49 | 404 |
| `/admin` | 166 | 332 | 332 | 298 | 6 | 1,258,604 | 527 | 404 |
| `/admin/workspace` | 218 | 444 | 444 | 1,042 | 6 | 5,101,879 | **42,939** | 404 |
| `/admin/projects` | 172 | 340 | 340 | 667 | 6 | 2,270,056 | 20,516 | 404 |
| `/admin/analytics` | 77 | 212 | 212 | 135 | 4 | 1,234,390 | 115 | 404 |
| `/editor/projects` | 19 | 152 | 152 | 79 | 6 | 1,323,826 | 1,829 | 404 |

`public/images/logo.jpeg` was **1,139,873 bytes** (a 1536×1024 PNG with a `.jpeg` name),
which is why `/login` transferred 1.23 MB of assets for 5.7 KB of HTML.

### Baseline tests

| suite | result |
|---|---|
| Unit (`node --test tests/unit/*.test.mjs`) | 30 / 30 pass |
| Playwright (`bash tests/run.sh`) | 89 pass, **1 fail** — `Project Drive Links › Editor can view both links (read-only)`. Pre-existing: the test looked for a card that lives in an inactive workspace panel, so the click target was never visible. |

## Baseline data-integrity invariants

Recorded so the optimised implementation can be diffed against them:

1. `computeFinancialSummary` counts completed projects only; client amount is
   `payment.clientAmount || payment.amount`; editor amount is
   `editorAmount || payment.editorAmount`; a zero value falls through to the fallback.
2. Payouts are `paid` only when `payment.<who>.status === "paid"`; a missing payout
   subdocument is *not* pending and *not* paid.
3. Workflow buckets come from `DASHBOARD_GROUPS` (`pending_assignment → unassigned`,
   `assigned|ongoing → active`, `submitted → review`, `completed → completed`); unknown
   or missing statuses increment `total` only.
4. Overdue means `dueDate < now` and status is not `completed`; missing due dates never
   count as overdue.
5. Editors are "available/busy/on leave" only when `isActive` is true.
6. The editor workload card's next deadline is the earliest non-completed project with a
   due date ≥ now for that editor.
7. Role gates: `adminRouter`/`ownerRouter` require auth + admin; `/editor/*` requires the
   `editor` role; notification APIs scope by recipient or role.

These invariants are now enforced by `tests/unit/dashboardAggregates.test.mjs` and the
harness `--verify` mode (see `DATA_INTEGRITY_REPORT.md`).
