# Deployment Sequence — PantherVisuals Dashboard Performance Optimisation

**Branch:** `performance/autonomous-optimisation`  
**Base:** `main @ 3cbd696`  
**Purpose:** Outline the steps to take the optimised code to production without touching production data, indexes, or credentials.

---

## Prerequisites (must be satisfied before running this sequence)

1. **Feature branch is checked out:**
   ```bash
   git checkout performance/autonomous-optimisation
   ```
2. **Working tree is clean:**
   ```bash
   git status --porcelain   # should produce no output
   ```
3. **Environment variables are configured** (same as production, *except* DB connection):
   - `PORT`, `SESSION_SECRET`, `JWT_SECRET`, `CLOUDINARY_URL`, etc.
   - **MongoDB URI must point to the isolated in-memory MongoDB used by the harness, NOT the production database.**
   - The harness uses `mongodb-memory-server` binary cached at `node_modules/.cache/mongodb-memory-server/mongod-x64-ubuntu-8.2.6`.
4. **`npm ci`** has been run to install `compression@^1.8.2` and all other dependencies (locked via `package-lock.json`).
5. **Index recommendations from `STAGE_5_INDEX_RECOMMENDATIONS.md` have been reviewed** separately. No indexes are applied automatically; this step is optional and requires explicit human approval.

---

## Step-by-Step Deployment Sequence

### Step 1: Verify the build and harness

```bash
# 1a. Run the full test suite against the in-memory MongoDB harness
MONGOMS_SYSTEM_BINARY="$(pwd)/node_modules/.cache/mongodb-memory-server/mongod-x64-ubuntu-8.2.6" \
  timeout 900 bash tests/run.sh

# Expected: 98/98 Playwright pass, 36/36 unit pass, 12/12 harness integrity pass
# If any fail, stop and resolve before proceeding.
```

```bash
# 1b. Run the performance harness to produce a final benchmark label
node performance-orchestrator/harness/run.mjs --label <label> --projects 1200 --browser --verify

# Expected: per-route timing/queries/bytes/EJS/explain/browser metrics;
#           12 integrity checks pass (data-integrity validation).
```

### Step 2: Smoke test against the isolated harness

```bash
# Run the harness with --browser to also capture Chromium paint/DOM metrics.
# Compare against committed baselines in performance-orchestrator/results/:
#   final-1200.json (expected to match or improve over baseline-1200.json)
```

### Step 3: Apply configuration changes (code already committed)

The following changes are already in the feature branch commits and do **not** need to be re-applied. This step is a confirmation that they are present:

| Change | Location | Commit |
|---|---|---|
| `compression()` middleware | `server.js` | `c6a7c0a` |
| Static asset cache headers (1h text, 7d images) | `server.js` | `c6a7c0a` |
| Logo re-encoded from PNG to JPEG (1.14 MB → 14 KB) | `public/images/logo.jpeg` | `c6a7c0a` |
| `notification-manager.js` client implemented | `public/js/notification-manager.js` | `c6a7c0a` |
| Conditional Socket.IO + defer in header.ejs | `views/partials/header.ejs` | `c6a7c0a` |
| Duplicate script removal from footer.ejs | `views/partials/footer.ejs` | `c6a7c0a` |
| Pagination partial `views/partials/pagination.ejs` | `views/partials/pagination.ejs` | `c6a7c0a` |
| `.pager` CSS added | `public/styles.css` | `c6a7c0a` |
| `DEFAULT_PAGE_SIZE`, `parsePage`, `paginate`, `escapeRegex`, `pageHref` in `utils/admin.js` | `utils/admin.js` | `c6a7c0a` |
| `getDashboardCounts`, `getDashboardSnapshot`, `getDashboardLists`, `getEditorWorkload`, `loadFinancialInputs` in `utils/workflow.js` | `utils/workflow.js` | `c6a7c0a` |
| Admin dashboard rewritten to 1 parallel wave | `routes/admin.js` | `c6a7c0a` |
| Server-side search + pagination on `/admin/projects`, `/admin/workspace`, `/admin/profits` | `routes/workflow.js` | `c6a7c0a` |
| Owner `/analytics` and `/payment-status` aggregation changes | `routes/owner.js` | `c6a7c0a` |
| Editor projects tab links (server-side) | `routes/workflow.js`, `views/editor/projects/index.ejs` | `c6a7c0a`, `68c0203` |
| Payment-status per-list tabs + pagination | `routes/owner.js`, `views/admin/payment-status.ejs` | `c6a7c0a` |
| Financial `computeFinancialSummary` fed projection from `loadFinancialInputs` | `utils/workflow.js` | `c6a7c0a` |

### Step 4: Start the application

```bash
# Use the test harness port (or your production port)
PORT=3999 npm start
# or, if using the harness:
node server.js
```

The app should start on the configured port. Verify:
- Server logs show `compression()` installed.
- Static assets have `Cache-Control` headers (1h for text, 7d for images).
- The logo file is the optimized JPEG (14 KB).

### Step 5: Smoke test critical routes

```bash
# Using Playwright or curl, verify the following routes render correctly:
#   GET /admin         -> dashboard, 7 queries or fewer (measured by harness)
#   GET /admin/workspace -> workspace with tabs
#   GET /admin/projects -> project list with server-side search/pagination
#   GET /admin/profits -> earnings ledger with server-side search
#   GET /admin/payment-status -> 4 metric cards + per-list tabs
#   GET /editor/projects -> editor project tabs
#   GET /login -> login page, transfer < 50 KB (compressed)
#   GET / -> home page
```

### Step 6: Verify role-based access

```bash
# As different users, verify access gates:
#   - Unauthenticated users can visit `/` and `/login`
#   - Editor cannot access admin-only routes (should redirect or 403)
#   - Admin can access all admin routes
#   - Owner can access owner-only routes (/analytics, /payment-status)
# These gates are unchanged from the base `main @ 3cbd696` implementation.
```

### Step 7: Verify financial parity (optional, harness-based)

```bash
# Run the differential test to confirm financial figures are bit-identical:
node --test tests/unit/dashboardAggregates.test.mjs

# Expected: all 1 financial parity tests pass (completedCount, totalClientAmount,
# totalEditorAmount, totalProfit, pendingPayment, paymentMade, totalPaid).
```

### Step 8: Production deployment (human-driven)

**Do not run this step automatically.** This step requires explicit human approval:

```bash
# 1. Ensure no pending migrations or index changes are auto-applied.
# 2. Deploy the feature branch to the production environment.
#    - Use your normal CI/CD pipeline (e.g., git push + deployment trigger).
#    - OR manually copy the built files if not using auto-deploy.
# 3. Run a production smoke test against the real MongoDB.
# 4. Monitor error logs for 15–30 minutes.
# 5. If everything is stable, merge the feature branch to main:
#    git checkout main
#    git merge --no-ff performance/autonomous-optimisation
# 6. Delete the feature branch:
#    git branch -d performance/autonomous-optimisation
# 7. Apply index recommendations from STAGE_5_INDEX_RECOMMENDATIONS.md
#    if and when explicit human approval is given (see Production Deployment Checklist).
```

### Step 9: Post-deployment verification

```bash
# Run a quick sanity check on the live site:
#   - Page loads for admin, editor, and unauthenticated users
#   - No JavaScript errors in the browser console
#   - Notification bell does not appear (or works) depending on sign-in state
#   - Pagination controls appear correctly on lists
#   - Financial figures display correctly (parity with expected values)
#   - Compression is active (check response headers `Content-Encoding: gzip`)
```

---

## Rollback Procedure

If any step produces unexpected behaviour:

1. **Stop the application.**
2. **Checkout the base branch:**
   ```bash
   git checkout main
   ```
3. **Restart the application** serving the base code.
4. **Verify that the pre-optimisation behaviour is restored.**
5. **Investigate the diff** to identify the root cause; reference `performance-orchestrator/ROLLBACK_GUIDE.md` for a detailed per-change rollback path.

All four feature commits are individually revertable:
```bash
git revert <commit-hash>   # for each commit, in reverse order
```

---

## Checklist Before Merging to Main

- [ ] Full test suite passes: 98/98 Playwright, 36/36 unit, 12/12 harness integrity
- [ ] Performance harness run: `--label <name> --projects 1200 --browser --verify` produces expected metrics
- [ ] No Critical or High issues remaining (see `CRITICAL_ISSUES.md`)
- [ ] Index recommendations reviewed separately (STAGE_5_INDEX_RECOMMENDATIONS.md)
- [ ] Production deployment checklist (`PRODUCTION_DEPLOYMENT_CHECKLIST.md`) reviewed and approved
- [ ] Environment variables confirmed (no production DB URI, no credentials hard-coded)
- [ ] Rollback procedure verified (git revert test on a single commit)
- [ ] Team approval obtained for merge to main