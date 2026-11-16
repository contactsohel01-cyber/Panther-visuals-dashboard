# Rollback Guide

Everything in this mission lives on the branch `performance/autonomous-optimisation`.
`main` is untouched, nothing is pushed, and no production system was contacted.

## Commits

| commit | contents | revert with |
|---|---|---|
| `e7496e6` | harness, benchmark results, baseline report | `git revert e7496e6` |
| `c6a7c0a` | all application optimisations, new/updated tests | `git revert c6a7c0a` |
| (cleanup) | removes the `toHexId` helper orphaned by the server-side search rewrite | `git revert <cleanup sha>` |
| (docs) | stage reports, benchmarks, checklists | non-functional; revert freely |

Whole-branch rollback: check out `main` when the server is stopped and restart on it. No
data migration is involved, so no database rollback is required.

**Never** use `git reset --hard` or `git clean -fd` here: the working tree may contain
unrelated user work, and the production branch is out of scope for this mission.

## Partial rollback by feature

Each area is isolated enough to revert on its own. Order matters only where a later change
depends on an earlier one.

| feature | files | rollback steps | dependency notes |
|---|---|---|---|
| Dashboard aggregation | `utils/workflow.js` (`getDashboardCounts`, `getDashboardSnapshot`, `getDashboardLists`, `getEditorWorkload`), `routes/admin.js` dashboard handler | restore the four functions and the handler's previous queries | both halves must move together: the handler expects the new return shapes |
| Counts API | `routes/workflow.js` (`/api/projects/counts`, `/api/editor/projects/counts`, three broadcast sites) | `getDashboardCounts(Project)` → `getDashboardCounts(await Project.find().lean())` and restore the in-memory implementation | depends on the previous row |
| Analytics | `routes/owner.js` | restore `Project.find().lean()` + filters | needs the in-memory `getDashboardCounts` |
| Pagination | `utils/admin.js` (helpers), `views/partials/pagination.ejs`, list handlers and templates | drop `pagination` locals and the partial include; restore the unpaginated queries | safe alone; search then has to move back to JavaScript or pagination will be wrong |
| Workspace tabs | `views/admin/workspace.ejs`, `GET /admin/workspace` | restore the three-panel template and the handler's `myProjects`/`ongoing`/`completed` locals | - |
| Compression | `server.js` (+ `compression` in `package.json`) | remove `app.use(compression())`; `npm install` to resync the lockfile | no other code depends on it |
| Logo | `public/images/logo.jpeg` | `git checkout main -- public/images/logo.jpeg` | none; references unchanged |
| Static cache | `server.js` (`express.static` options) | restore the default `express.static(path)` | none |
| Notification client | `public/js/notification-manager.js`, `views/partials/header.ejs`, `views/partials/footer.ejs` | delete the script and revert the two partials (the 404 returns) | the client is the only consumer of the socket client script |

## Runtime rollback without a redeploy

If a deploy must be undone before a new build is available:

1. Revert the environment to the previous release; the app has no schema or data
   migrations, so no data fix-up is needed.
2. If compression is suspected in a proxy/CDN double-encoding issue, set the deployment to
   the previous release rather than editing `server.js` by hand — the only lever is that
   single middleware line.
3. If pagination caused a UX complaint, `/admin/*` lists accept no `page` parameter and
   then show page 1, which still contains every column and action. There is no data loss
   risk: pagination never writes.

## Verification after any rollback

```bash
node --test tests/unit/*.test.mjs          # expects 36 (or 30 on main)
bash tests/run.sh                          # expects 98 (or 89 + 1 known failure on main)
node performance-orchestrator/harness/run.mjs --label after-rollback --projects 1200 --verify
```

Compare the last label against `results/baseline-1200.json` with
`harness/compare.mjs` to confirm you are back at the pre-optimisation profile.

## Data safety

There is nothing to undo in the database:

* no schema change, no enum change, no index created or dropped;
* no document written outside the disposable in-memory databases the harness and tests
  create;
* the only proposed database change (indexes) is documented in
  `STAGE_5_INDEX_RECOMMENDATIONS.md` and has **not** been applied anywhere.

If the index proposals are eventually applied, that rollback is a `dropIndex` on the same
key names, listed in the same document.
