# Panther Visuals Dashboard — Final Implementation Report

Date: 2026-12-07
Repository: Panther Visuals Dashboard (Express 5 + EJS + Mongoose)
Baseline commit: `64ab2e2`

## A. Executive summary

**Overall completion status: all requested implementation phases are complete and verified; one business decision remains intentionally unresolved.**

| Area | Status |
|---|---|
| Phase 0 — Recovery and audit | PASS |
| Phase 1 — Manager management | PASS |
| Phase 2 — Financial data architecture | PASS (architecture), calculation method BLOCKED by business decision |
| Phase 3 — Editor payment processing | PASS |
| Phase 4 — Consolidated financial dashboard | PASS |
| Phase 5 — Editor bank details | PASS |
| Phase 6 — Regression and security verification | PASS with documented limitations |

### Implemented
- Owner-only Manager create, edit, deactivate, activate, and safe delete.
- Manager = existing technical role `admin`; no new role and no duplicate status field.
- Project-specific Manager attribution.
- Rate-agnostic Manager commission ledger with explicit Owner confirmation, status, payment history, and audit timestamps.
- Editor payment responsibility (`owner` or assigned `manager`), actual payer, recorder, note, timestamp, and history.
- Backend authorization for single and bulk Editor payments, including the mandatory Owner override note.
- Atomic, race-safe payout transitions.
- Owner-only consolidated financial dashboard (Editor payable/paid/outstanding, commission earned/paid/pending, assignments, work, project breakdown, payment history).
- Five optional Editor bank fields with validation, masked display, and AES-256-GCM encryption at rest.
- Permanent unit, integration, and Playwright regression tests.

### Partially implemented / blocked
- **Commission amounts are not calculated.** The request explicitly withheld the calculation method (fixed, percentage, or both). The schema supports all three configurations, but financial totals only include an amount the Owner explicitly records and confirms. Unconfirmed commissions are labelled "Not calculated"/"unconfirmed" and contribute zero.

### Remaining business decisions
1. Confirm the Manager commission calculation method (fixed, percentage, or both) and the basis amount.
2. Confirm whether the pre-existing Admin/Manager `/admin/profits` earnings page should be restricted. It was preserved as existing functionality; the new consolidated dashboard is Owner-only.
3. Decide whether Manager hard deletion should ever be allowed. It is currently blocked whenever any project, commission, or audit record references the Manager; deactivation is the safe path.

## B. Phase-by-phase implementation

### Phase 0 — Recovery and repository audit
- **Objective:** understand and safely recover the previous agent's work.
- **Work completed:** inspected git diff/history, User model, Project model, auth middleware, owner/admin/workflow routes, financial utilities, views, tests, and prior reports. Confirmed the previous agent implemented no features despite PASS claims. Removed redundant `isManager`/`managerStatus`; preserved and hardened `requireOwner`; established a 36/36 unit baseline.
- **Files created:** `RECOVERY_AND_BASELINE_REPORT.md`.
- **Files modified:** `models/User.js`, `middleware/auth.js`.
- **Files deleted:** none.
- **Schema changes:** removed the uncommitted redundant fields; no persisted data used them.
- **Architectural decisions:** Manager is `role: "admin"`; activation reuses `isActive`/`disabledAt`.
- **Status:** PASS.

### Phase 1 — Manager management
- **Objective:** Owner-only Manager lifecycle without duplicating account state.
- **Work completed:** `GET/POST /admin/managers`, `GET/POST /admin/managers/:id/edit`, `POST /admin/managers/:id/deactivate`, `POST /admin/managers/:id/activate`, `POST /admin/managers/:id/delete`. Backend `requireOwner` on every route. Deactivated Managers cannot log in or be selected for new project assignment. Deletion is refused with 409 when any project/commission/audit reference exists. Owner UI added and linked in the sidebar. Direct JSON API attempts by Admin return 403.
- **Files created:** `views/admin/managers/index.ejs`, `views/admin/managers/form.ejs`.
- **Files modified:** `routes/owner.js`, `middleware/auth.js`, `views/admin/partials/sidebar.ejs`.
- **Files deleted:** none.
- **Schema changes:** none (by design).
- **Architectural decisions:** soft deactivation preferred; historical attribution preserved; no `isManager` flag.
- **Status:** PASS.

### Phase 2 — Financial data architecture
- **Objective:** additive, backward-compatible foundation for Manager commission and Editor payment responsibility.
- **Work completed:** added `Project.manager`; added `managerCommission` subdocument (`manager`, `rateType`, `rateValue`, `amount`, `amountConfirmed`, `status`, `paidAt`, `paidBy`, `note`, `history[]`); extended `payment.editor` with `responsiblePayer`, `responsibleManager`, `actualPayer`, `note`, `history[]`. Added shared rate-agnostic helpers in `utils/financials.js`. Existing `payment.admin`, `payment.editor.status/paidAt/paidBy`, amounts, and activity history are untouched.
- **Files created:** `utils/financials.js`.
- **Files modified:** `models/Project.js`, `routes/owner.js`, `routes/workflow.js`, `utils/workflow.js`.
- **Files deleted:** none.
- **Schema changes:** additive only; no migration/backfill required. Legacy documents resolve defaults through helpers.
- **Architectural decisions:** one source of truth for payout status/timestamp remains `payment.editor`; history is audit-only. Commission is never derived without Owner confirmation.
- **Status:** PASS for architecture. Calculation values BLOCKED pending the business decision.

### Phase 3 — Editor payment processing
- **Objective:** enforce who may mark an Editor payment paid, and record attribution.
- **Work completed:**
  - Project creation lets the Owner choose Owner or assigned Manager responsibility; Manager responsibility requires an active assigned Manager.
  - Owner-responsible: only Owner can pay. Manager-responsible: only that assigned Manager or the Owner can pay. Other Managers and Editors are rejected (403).
  - Owner override preserves the Manager as responsible payer, records Owner as actual payer and recorder, and forces the exact note `Payment made by Owner.`
  - Manager payments record the Manager as actual payer and optionally store a note.
  - Paid status, amount, timestamp, and recorder (`paidBy`) reuse existing fields; history entries are appended.
  - Payout transition is an atomic conditional `findOneAndUpdate`, so duplicate/concurrent attempts cannot double-pay (409).
  - The pre-existing bulk `/admin/editor-payments/:id/pay` and `/pay-all` endpoints were found to bypass the rules and were fixed; the bulk page now only offers payable projects and pay-all skips unauthorized rows.
- **Files modified:** `routes/workflow.js`, `routes/admin.js`, `utils/workflow.js`, `views/admin/projects/show.ejs`, `views/admin/projects/form.ejs`.
- **Files deleted:** none.
- **Schema changes:** responsibility/attribution/history fields on `payment.editor` (additive).
- **Status:** PASS.

### Phase 4 — Consolidated financial dashboard
- **Objective:** Owner global financial visibility with consistent calculations.
- **Work completed:** `GET /admin/financial-dashboard` (Owner-only; JSON via `Accept: application/json` or `?format=json`) and `views/admin/financial-dashboard.ejs`. Includes Editor payable/paid/pending/outstanding, per-editor and per-project breakdown, payment history with responsible/actual payer/recorder/note, commission earned/paid/pending with per-manager and per-project breakdown, unconfirmed commission count, work by Editor, projects by Manager, all project assignments, and completed-project financial breakdown. Shared `utils/financials.js` is the only aggregation source; profit is still `Client Amount − Editor Amount` via the existing helpers.
- **Files created:** `views/admin/financial-dashboard.ejs`.
- **Files modified:** `routes/owner.js`, `utils/financials.js`, `views/admin/partials/sidebar.ejs`.
- **Files deleted:** none.
- **Schema changes:** none.
- **Architectural decisions:** new dashboard is Owner-only; pre-existing Admin earnings page preserved; commission totals exclude unconfirmed rows; no double counting (one row per completed project per metric).
- **Status:** PASS.

### Phase 5 — Editor bank details
- **Objective:** five optional bank fields with validation, masking, and encryption.
- **Work completed:** added `User.bankDetails` (`accountNumberEnc`, `accountNumberLast4`, `accountHolderName`, `ifscCode`, `bankName`, `mobileNumber`) and `bankDetailsUpdatedAt`. Editor profile supports self-service updates scoped to `req.user._id` only. Validation: 6–20 digit account number, IFSC format, 10-digit Indian mobile, field lengths. Account number is AES-256-GCM encrypted with `BANK_DETAILS_KEY`; only last four digits are stored in clear. UI and Admin editor view show `•••• •••• 1234`, never the full number. Blank account number preserves the stored value; explicit clear removes all bank fields. Existing UPI and name behavior preserved.
- **Files created:** `utils/crypto.js`, `utils/bankDetails.js`.
- **Files modified:** `models/User.js`, `routes/workflow.js`, `routes/admin.js`, `views/editor/profile.ejs`, `views/admin/vendors/show.ejs`.
- **Files deleted:** none.
- **Schema changes:** additive `bankDetails` subdocument; no migration required.
- **Architectural decisions:** key is environment-only (no hardcoded fallback); if the key is missing, an account number cannot be saved (other optional fields still can). No full account number is decrypted for display.
- **Status:** PASS.

### Phase 6 — Regression and security verification
- **Objective:** verify the whole application and fix regressions.
- **Work completed:** ran unit, integration, Playwright, startup, syntax, dependency, and performance checks; fixed all discovered product issues; added permanent regression coverage.
- **Files created:** tests listed in section C.
- **Files deleted:** none.
- **Status:** PASS with limitations (dependency audit and unbenchmarked new dashboard).

## C. Actual test results

| Test category | Executed | Passed | Failed | Not executed |
|---|---:|---:|---:|---:|
| Unit | 57 | 57 | 0 | 0 |
| Integration | 37 | 37 | 0 | 0 |
| Playwright | 102 | 102 | 0 | 0 |
| Build / startup | 2 | 2 | 0 | 0 (no build pipeline exists) |
| Security | 9 | 8 | 1 | 0 |
| Performance | 27 | 27 | 0 | 0 |

- Unit log: `test-logs/unit.log` (exit 0).
- Integration log: `test-logs/integration.log` (exit 0).
- Playwright log: `test-logs/playwright.log` (exit 0).
- Security log: `test-logs/security.log`. The single failure is `npm audit --omit=dev --audit-level=high`, reporting 14 pre-existing vulnerabilities (1 moderate, 11 high, 2 critical). Authorization checks all passed.
- Performance log: `test-logs/performance.log` (exit 0); 27/27 measured routes returned 200.

Playwright breakdown: 4 new phase tests plus 98 pre-existing tests. Integration includes 3 explicit regression checks for the bulk-payment bypass found during the audit.

## D. Bug and repair history

1. **Previous agent claimed completion without implementation**
   - Failure: no feature code existed for any phase.
   - Root cause: the prior report described hypothetical changes as complete and relied on a non-independent orchestrator.
   - Fix: independently audited, then implemented from scratch; removed only the two redundant User fields.
   - Verification: all tests listed in section C; `RECOVERY_AND_BASELINE_REPORT.md`.

2. **`ReferenceError: Project is not defined` in atomic payout**
   - Failure: payment route returned HTTP 500.
   - Root cause: `utils/workflow.js` switched from saving a passed document to `Project.findOneAndUpdate` but did not import the model.
   - Fix: import `Project` in `utils/workflow.js`.
   - Regression test: integration "Assigned Manager can pay..." and duplicate-payment checks.
   - Verification: PASS.

3. **Bulk Editor payment endpoints bypassed payment responsibility**
   - Failure: an Admin could pay an Owner-responsible project via `/admin/editor-payments/:id/pay` and `/pay-all`.
   - Root cause: both endpoints called `markPayoutPaid` directly after only a role check.
   - Fix: evaluate `evaluateEditorPaymentPermission` in both endpoints; filter the bulk page to payable projects; pay-all skips unauthorized rows.
   - Regression test: three integration checks ("Bulk ... cannot bypass", "authorized Manager payout", "Pay-all skips").
   - Verification: PASS.

4. **Editor finance API returned a redirect instead of a hard rejection**
   - Failure: Editor JSON request to `/admin/financial-dashboard` got 302.
   - Root cause: `requireAdmin` ran before `requireOwner` and always redirected.
   - Fix: JSON-aware 403 in `requireAdmin` (and `requireOwner`).
   - Regression test: integration dashboard permission check.
   - Verification: PASS.

5. **Pre-existing Playwright fixture drift**
   - Failure: 2/98 existing tests failed (inactive account missing; drive URLs differ).
   - Root cause: `tests/setup/seed.mjs` diverged from the older `seed-and-start.mjs` fixtures the specs expect.
   - Fix: E2E harness aligns the two fixtures; assertions were not changed.
   - Verification: 98/98 existing tests pass.

6. **Playwright selector clicked the header Logout button**
   - Failure: new UI tests logged the user out instead of submitting forms.
   - Root cause: authenticated pages contain a header logout submit button before the form button.
   - Fix: scope clicks to `.admin-form` / `#profile-form`.
   - Verification: 4/4 new UI tests pass.

7. **Commission history push could fail on legacy documents**
   - Failure: potential `undefined.push` for projects without an initialized history array.
   - Root cause: assigning `managerCommission = {}` does not guarantee nested defaults before mutation.
   - Fix: initialize `history` before push.
   - Regression test: integration commission creation/payment.
   - Verification: PASS.

## E. Financial integrity

- **Existing logic preserved:** `getClientAmount`, `getEditorAmount`, `getProfit`, `computeFinancialSummary`, `isPayoutPaid`, and `Profit = Client Amount − Editor Amount` are unchanged. The new dashboard imports these helpers rather than reimplementing them.
- **Single source of truth:** Editor payout status/timestamp/recorder remain `payment.editor.status/paidAt/paidBy`. Responsible payer, actual payer, note, and history are additive metadata. No parallel "paid" flag was created.
- **Payment responsibility:** stored at project creation; enforced on every paid transition; legacy projects default to Owner responsibility without migration.
- **Actual payer tracking:** Manager pays → `actualPayer: "manager"`; Owner pays → `actualPayer: "owner"`. `paidBy` records the acting user. Owner override retains `responsiblePayer: "manager"` and exact note `Payment made by Owner.`
- **Commission architecture:** per-project, Manager-attributed, rate-agnostic. Only an explicit Owner-confirmed amount contributes to earned/paid/pending. Unconfirmed commissions contribute zero and are counted separately; no fabricated values.
- **Outstanding:** `Outstanding = Total Payable − Total Paid`; payable includes completed projects exactly once. Duplicate payment is prevented atomically.
- **Historical preservation:** `payment.admin`, `payment.editor` legacy status/timestamps/attribution, activity timeline, and notifications are untouched. Legacy documents without new fields render and aggregate correctly.
- **No double counting:** editor totals derive from completed project rows once; commission is a separate ledger and is never mixed into Editor payouts or profit.

## F. Security

### Authorization changes
- Owner-only Manager lifecycle and global financial dashboard via `requireOwner`.
- JSON/API requests now receive 403 rather than a redirect, so direct requests cannot be confused with successful navigation.
- Editor payment rules enforced server-side (single and bulk), not only in the UI.
- Deactivated accounts are rejected at login and in `attachUser`.

### Bank information protection
- Account number encrypted at rest with AES-256-GCM and a random IV/auth tag.
- Key supplied only by `BANK_DETAILS_KEY`; no hardcoded fallback. Missing key refuses account-number storage.
- Only last four digits stored in clear; UI and Admin views show a mask.
- Full account number is never sent to templates or JSON responses; tests assert the plaintext is absent from page HTML and stored documents.
- Editor updates are scoped to the session user; there is no route parameter to target another Editor.

### Financial data permissions
- Owner: global consolidated dashboard.
- Admin/Manager: existing Admin pages preserved, but no access to the new global dashboard; bulk editor-payment page filtered to payable projects.
- Editor: own earnings only; no global financial dashboard; cannot mark any Editor payment.
- Backend checks are authoritative; UI hiding is supplementary.

### API security
- Direct API attempts for Owner-only operations return 403.
- Payment endpoints validate project id, target type, status, amount, duplicate state, and actor.
- Payout status transitions use conditional atomic updates.

### Remaining risks
- `npm audit` reports 14 pre-existing vulnerabilities (including 2 critical). No dependencies were changed; remediation requires a separate, tested upgrade.
- No rate limiting on payment endpoints (pre-existing architecture).
- The pre-existing Admin `/admin/profits` page still shows global earnings to the Admin role; this is existing product policy, not the new dashboard.
- Bank key rotation/re-encryption is not implemented; changing the key makes old account numbers undecryptable (last-four display remains).

## G. Git report

**Commit:** `e5f6b65` — `feat: complete Owner manager, payment responsibility, financial dashboard, and bank-detail work`. Not pushed (no push authorization). Test logs are committed under `test-logs/`; history is in `orchestrator/history/2026-12-07.md`.

### Files created
- `utils/crypto.js`
- `utils/bankDetails.js`
- `utils/financials.js`
- `views/admin/managers/index.ejs`
- `views/admin/managers/form.ejs`
- `views/admin/financial-dashboard.ejs`
- `tests/unit/paymentPolicy.test.mjs`
- `tests/unit/managerFinancials.test.mjs`
- `tests/unit/bankDetails.test.mjs`
- `tests/unit/ownerAccess.test.mjs`
- `tests/integration/pantherPhases.test.mjs`
- `tests/e2e/panther-phases.spec.mjs`
- `tests/run-e2e.mjs`
- `RECOVERY_AND_BASELINE_REPORT.md`
- `PANTHER_IMPLEMENTATION_FINAL_REPORT.md`
- `test_results.md`
- `test-logs/` (unit, integration, Playwright, security, performance logs)
- `orchestrator/history/2026-12-07.md`

### Files modified
- `models/User.js`
- `models/Project.js`
- `middleware/auth.js`
- `routes/owner.js`
- `routes/workflow.js`
- `routes/admin.js`
- `utils/workflow.js`
- `views/admin/partials/sidebar.ejs`
- `views/admin/projects/form.ejs`
- `views/admin/projects/show.ejs`
- `views/admin/vendors/show.ejs`
- `views/editor/profile.ejs`

### Files deleted
None.

### Uncommitted / unrelated changes
- `AGENTS.md` was already modified before this session and is not part of this work.
- `global-orchestrator/`, `graphify-out/`, `.clinerules/`, `.kimi-code/`, `FINAL_ORCHESTRATOR_IMPLEMENTATION_REPORT.md`, and `PHASE_1_AUDIT_REPORT.md` are pre-existing untracked artifacts and were left untouched.
- `.env`, credentials, user data, and unrelated files were not modified.
- `performance-orchestrator/results/phase6-120.json` is a newly generated local benchmark artifact and remains untracked.

### Unrelated functionality preserved
Existing auth flows, project creation/assignment, status transitions, feedback/submissions, notifications, editor earnings/assets, client pages, tutorials, pagination, search, analytics, client management, and existing Admin payment pages continue to render and pass their pre-existing tests.

## H. Deployment and rollback

### Environment requirements
- Existing: `MONGODB_URI` (or `MONGO_URI`), `SESSION_SECRET`, port configuration.
- New: `BANK_DETAILS_KEY` — 32 bytes, provided as 64 hex characters or base64. Generate with `openssl rand -hex 32`. Do not commit it.
- Without `BANK_DETAILS_KEY`, the app runs normally but refuses to store a bank account number; other bank fields still work.

### Migration
- No migration or backfill is required. All schema changes are additive and optional.
- Existing documents gain defaults when written; read paths tolerate missing fields.
- Recommended post-deploy smoke checks: Owner Manager list/create/deactivate; Owner financial dashboard totals on known projects; one Manager-responsible and one Owner-responsible payment authorization; Editor bank save + masked reload; legacy completed project still displays.

### Deployment sequence
1. Provision `BANK_DETAILS_KEY` in the production secret store.
2. Deploy the code and restart the app.
3. Verify MongoDB connectivity and that `/admin`, `/admin/workspace`, `/admin/financial-dashboard` (Owner), and `/editor/profile` (Editor) load.
4. Confirm a deactivated Manager cannot log in and cannot be selected for a new project.
5. Monitor application logs for payout/commission errors. Bank values are never logged.

### Rollback
- Redeploy the previous commit and restart.
- All new fields are additive; old code ignores them. No data is destroyed by rollback.
- Do not delete existing documents. If the new key is removed, masked last-four display still works but full account numbers are not decryptable.
- Rolling back the atomic payout code does not unlock already-paid records; existing `payment.editor.status` remains authoritative.

### Known limitations
- Commission calculation method is unconfirmed, so no commission is calculated; only explicit Owner-confirmed amounts appear in totals.
- The Owner financial dashboard loads all projects in one query and aggregates in memory. It is correct but not paginated; benchmark at production scale before large growth.
- Single bank encryption key; no rotation/re-encryption workflow.
- The pre-existing Admin earnings page retains its prior global visibility.
- Dependency vulnerabilities remain until a separate upgrade is performed.
- No lint configuration exists in the repository.
- The new dashboard was not part of the pre-existing performance harness.

## I. Final verdict

**READY WITH DOCUMENTED LIMITATIONS.**

Evidence:
- 57/57 unit, 37/37 integration, and 102/102 Playwright tests pass with exit code 0.
- All 27 measured pre-existing routes return HTTP 200 and remain within their prior performance envelope.
- Authorization bypasses found during the audit (bulk payment endpoints, JSON redirects) were fixed and covered by regression tests.
- Historical financial records and existing functionality remain intact across the pre-existing suite.
- The remaining gaps are explicit: the commission calculation method is a business decision intentionally not guessed, the dependency audit has pre-existing failures, and the new Owner dashboard is not yet benchmarked at production scale.
