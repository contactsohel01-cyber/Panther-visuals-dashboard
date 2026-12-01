# Production Deployment Checklist

Nothing here has been executed. The mission explicitly forbids deploying, restarting
production, changing production environment variables or applying index changes. This list
is what a human needs to do, in order, to ship the branch safely.

## 0. Preconditions

- [ ] Review the diff on `performance/autonomous-optimisation` (`git diff main...HEAD`).
- [ ] Confirm the branch is green: `node --test tests/unit/*.test.mjs` (36) and
      `bash tests/run.sh` (98).
- [ ] Confirm no production access happened: `git log main..HEAD --stat` shows only the
      files listed in `ORCHESTRATOR_STATUS.md`.
- [ ] Take a database backup/snapshot before touching indexes (step 5).

## 1. Environment variables

**No new environment variables are required.** `compression` needs no configuration. The
app still reads `MONGODB_URI` / `MONGO_URI`, `SESSION_SECRET`, `PORT` and Cloudinary
credentials exactly as before.

- [ ] Do **not** change `SESSION_SECRET` as part of this deploy. Changing it invalidates
      every active session; the optimisation work does not require it.

## 2. Dependency change

`compression@^1.8.2` is the only new dependency (`package.json`, `package-lock.json`).

- [ ] Install with the lockfile on the deploy target (`npm ci`) rather than `npm install`.
- [ ] If the platform builds from a lockfile, confirm the lockfile was committed (it was).

## 3. Deployment

- [ ] Merge the branch (no force-push, no direct push to `main` from an unattended process).
- [ ] Deploy as usual; the app has no migration step.
- [ ] Watch the first requests for `ValidationError` — expected: none, because no schema or
      enum changed. The known enum trap from `AGENTS.md` is not touched by this work.

## 4. Post-deploy smoke test (5 minutes)

Sign in and check, in this order:

- [ ] `/admin` — eight project metrics, three editor metrics, profit block, workload cards,
      upcoming deadlines, recent activity, recent notifications, recent projects.
      Compare "Completed" and "Payment done" against a direct count.
- [ ] `/admin/workspace` — tabs switch by URL, filters submit, card actions (assign,
      continue, complete, pay, delete) still work on a test project.
- [ ] `/admin/projects` — search, filter, type, pagination link preserves filters.
- [ ] `/admin/profits` — totals equal the previous release for the same data; highest and
      lowest earning projects are unchanged.
- [ ] `/admin/editor-payments` — per-editor outstanding totals unchanged; "View all" link
      shows the paginated list.
- [ ] `/admin/payment-status` — four tabs, counts unchanged.
- [ ] `/editor/projects` — each tab, accept flow, project detail.
- [ ] Notification bell — badge count matches `/api/notifications/unread-count`, dropdown
      opens, "Mark all read" works, a live transition raises a new notification.
- [ ] Logo renders on the header, sidebar, login and signup pages.
- [ ] Hard-reload once: no 404s in the network tab.

## 5. Indexes (separate, explicit approval)

See `STAGE_5_INDEX_RECOMMENDATIONS.md`. Do this **after** the deploy is verified, in a
low-traffic window, one index at a time, with `explain()` verification after each:

- [ ] Approval recorded from the owner/admin.
- [ ] `createIndex` × 6 as listed.
- [ ] `explain("executionStats")` confirms `IXSCAN` and reduced `totalDocsExamined`.
- [ ] Only then drop the redundant `priority_1_createdAt_-1`.
- [ ] Note: the schema file was intentionally left unchanged, so `autoIndex` will not build
      these on restart. If you prefer Mongoose-managed indexes, change the schema in a
      separate reviewed commit instead of relying on the planner.

## 6. Cache/edge considerations

- Static assets now send `max-age=3600` (images/fonts `604800`). If a CDN sits in front:

  - [ ] Purge the CDN cache for `/styles.css`, `/js/*`, `/images/logo.jpeg` on deploy.
  - [ ] Confirm the CDN is not stripping `Content-Encoding` (double encoding shows up as
        a broken page in the browser, which the smoke test would catch immediately).

- If the platform terminates compression itself, `compression()` is idempotent: it skips
  responses that already carry `Content-Encoding`. No conflict.

## 7. Rollback trigger and procedure

Roll back if any of the following appears in the first hour:

* a 500 on any list page, or a flash error on a transition that previously succeeded;
* financial totals on `/admin` or `/admin/profits` that differ from the previous release;
* an editor unable to see a project they own;
* notification badge or dropdown errors in the console.

Procedure: `ROLLBACK_GUIDE.md`. There is no data migration to reverse.

## 8. Monitoring after deploy (recommended, not implemented)

- APM response time for `/admin`, `/admin/workspace`, `/admin/projects` (expect tens of ms
  server time, dominated by network).
- MongoDB slow-query log: `projects` statements should drop from ~73 per dashboard load to
  ~7, and `Project.find({})` full scans should disappear from the log entirely.
- Response size at the edge: compressed HTML should be single-digit KB.

No new monitoring dependency was added, per the mission's rule.
