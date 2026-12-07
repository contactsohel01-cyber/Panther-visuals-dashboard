# Graph Report - PantherVisuals Dashboard  (2026-12-07)

## Corpus Check
- 178 files · ~131,578 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 8 file(s) not represented in the graph (top: .log 5, (none) 2, .css 1)

## Summary
- 1125 nodes · 1935 edges · 69 communities (55 shown, 14 thin omitted)
- Extraction: 89% EXTRACTED · 11% INFERRED · 0% AMBIGUOUS · INFERRED: 207 edges (avg confidence: 0.94)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `d4a0e406`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- mongoose
- routes/admin.js
- harness/run.mjs
- package.json
- @playwright/test
- server.js
- utils/admin.js
- dependencies
- NotificationBell
- compare.mjs
- harness/seed.mjs
- renderNotes.test.mjs
- opencode.json
- measure
- run.sh
- utils/workflow.js
- redactSecrets
- Panther Visuals Dashboard — Global Orchestrator Implementation Report
- STATUS.md
- StateManager
- Panther Visuals Dashboard — Final Implementation Report
- Panther Visuals Dashboard — Phase 1 Audit Report
- requestSecurity.test.mjs
- global-orchestrator/package.json
- Project.js
- Workflow Coverage
- requireAdmin
- bankDetails.js
- start-server.mjs
- TaskManager
- pantherPhases.test.mjs
- Orchestrator
- ✅ Completed
- Step-by-Step Deployment Sequence
- .constructor
- G. Remediation strategy
- Stage 6 — Integration and Regression Report
- Global Orchestrator — Final Verification Report
- Orchestrator Status
- Production Deployment Checklist
- Stage 4 — Server-side Pagination and Rendering
- pageHref
- Panther Visuals Dashboard — Recovery and Baseline Report
- orchestrator.js
- .status
- Scheduler
- Orchestrator Rules
- Panther Global Orchestrator
- RequirementParser
- Orchestrator Rules
- What changed
- Test Results Log
- Classification Detail
- ReportGenerator
- Stage 5 — Index Recommendations
- Production Readiness Audit — PantherVisuals Dashboard Performance Optimisation
- Scanner
- approval-manager.js
- Performance Baseline
- DependencyAnalyzer
- RegressionEngine
- Before / After Benchmarks
- Rollback Guide
- cloudinary.js
- ContextBuilder
- devDependencies
- scripts

## God Nodes (most connected - your core abstractions)
1. `mongoose` - 28 edges
2. `computeFinancialSummary()` - 28 edges
3. `StateManager` - 27 edges
4. `TaskManager` - 20 edges
5. `getDashboardCounts()` - 19 edges
6. `NotificationBell()` - 18 edges
7. `getEditorAmount()` - 16 edges
8. `requireAdmin()` - 15 edges
9. `Project` - 15 edges
10. `isPayoutPaid()` - 15 edges

## Surprising Connections (you probably didn't know these)
- `RC-12 — Startup hard-fails when MongoDB is unavailable` --references--> `connectDb()`  [INFERRED]
  PANTHERVISUALS_PERFORMANCE_ROOT_CAUSE_REPORT.md → config/db.js
- `C.4 Non-measured components in the request lifecycle` --references--> `attachUser()`  [INFERRED]
  PANTHERVISUALS_PERFORMANCE_ROOT_CAUSE_REPORT.md → middleware/auth.js
- `Implementation Plan` --references--> `requireEditor()`  [INFERRED]
  FINAL_ORCHESTRATOR_IMPLEMENTATION_REPORT.md → middleware/auth.js
- `Financial Visibility for Admin/Manager (PENDING):` --references--> `requireAdmin()`  [INFERRED]
  PHASE_1_AUDIT_REPORT.md → middleware/auth.js
- `Key Observations:` --references--> `requireAdmin()`  [INFERRED]
  PHASE_1_AUDIT_REPORT.md → middleware/auth.js

## Import Cycles
- None detected.

## Communities (69 total, 14 thin omitted)

### Community 0 - "mongoose"
Cohesion: 0.09
Nodes (22): bankDetailsSchema, userSchema, bcryptjs, mongodb-memory-server, mongoose, uri, __dirname, uri (+14 more)

### Community 1 - "routes/admin.js"
Cohesion: 0.12
Nodes (25): Notification, notificationSchema, WORKSPACE_SORTS, WORKSPACE_TAB_FOR_STATUS, WORKSPACE_TABS, workspaceSearchClause(), getProjectFormData(), getIO() (+17 more)

### Community 2 - "harness/run.mjs"
Cohesion: 0.05
Nodes (28): agent, bcrypt, bootStart, cachedBinary, DAY_START, distributions, editorProjectId, ejs (+20 more)

### Community 3 - "package.json"
Cohesion: 0.11
Nodes (17): author, description, keywords, license, main, name, type, version (+9 more)

### Community 4 - "@playwright/test"
Cohesion: 0.06
Nodes (16): @playwright/test, goToNewProject(), login(), USERS, USERS, USERS, createProject(), login() (+8 more)

### Community 5 - "server.js"
Cohesion: 0.12
Nodes (16): sessionMiddleware, requireDb(), User, compression, express, socket.io, adminRouter, authRouter (+8 more)

### Community 6 - "utils/admin.js"
Cohesion: 0.27
Nodes (7): Remaining risks, fromIstParts(), normalizeProjectType(), PROJECT_TYPES, startOfIstDay(), toIstDateParts(), validateUrl()

### Community 7 - "dependencies"
Cohesion: 0.12
Nodes (17): dependencies, bcryptjs, cloudinary, compression, connect-flash, @dietrichgebert/ponytail, dotenv, ejs (+9 more)

### Community 8 - "NotificationBell"
Cohesion: 0.05
Nodes (39): 0. Method, environment and honesty statement, A. Executive summary, B. Confirmed root causes, C.1 Server-side, 1,200 projects / 12 editors, C.2 Scaling: 120 → 1,200 projects (10× data), C.3 Browser measurements (Playwright/Chromium, cold vs warm, local), C.4 Non-measured components in the request lifecycle, C. Performance measurements (+31 more)

### Community 9 - "compare.mjs"
Cohesion: 0.25
Nodes (5): after, before, [beforeLabel, afterLabel], RESULTS, ROOT

### Community 10 - "harness/seed.mjs"
Cohesion: 0.22
Nodes (7): addProjects(), DEFAULT_PASSWORD, FIELDS, makeProject(), PRIORITIES, STATUSES, TIMELINE_ACTIONS

### Community 11 - "renderNotes.test.mjs"
Cohesion: 0.57
Nodes (4): cleanUrl(), escapeHtml(), linkifyUrls(), renderNotes()

### Community 13 - "measure"
Cohesion: 0.67
Nodes (3): measure(), rawRequest(), resetCounters()

### Community 16 - "utils/workflow.js"
Cohesion: 0.06
Nodes (59): High (0 issues), Step 3: Apply configuration changes (code already committed), E. Financial integrity, I. Direct answers to the six questions, RC-1 — Unbounded whole-collection reads used to compute counts and money, 2. Financial equivalence, 3. Counts and dashboard metrics equivalence, 4. Reachability after pagination (+51 more)

### Community 17 - "redactSecrets"
Cohesion: 0.07
Nodes (17): AgentManager, OpenCodeAdapter, Executor, ProcessRunner, ensureLockDir(), LOCK_DIR, TaskLock, successMessage() (+9 more)

### Community 18 - "Panther Visuals Dashboard — Global Orchestrator Implementation Report"
Cohesion: 0.06
Nodes (35): Code Changes (described), Code Changes (described), Code Changes (described), Code Changes (described), Code Changes (described, not applied to avoid risk), Commands Used via Global Orchestrator, Conclusion, Executive Summary (+27 more)

### Community 19 - "STATUS.md"
Cohesion: 0.06
Nodes (34): AI Instructions, Architecture, Architecture, Changes, Current Architecture, Dashboard 404 Fix — Broken Error Handler Redirect, Earnings Calculation, Earnings Ledger (Permanent Record) (+26 more)

### Community 20 - "StateManager"
Cohesion: 0.14
Nodes (8): STATUSES, StateManager, dbPath(), ensureStateDir(), listKeys(), readJson(), removeKey(), writeJson()

### Community 21 - "Panther Visuals Dashboard — Final Implementation Report"
Cohesion: 0.06
Nodes (32): A. Executive summary, API security, B. Phase-by-phase implementation, Bank information protection, C. Actual test results, Deployment sequence, Environment requirements, F. Security (+24 more)

### Community 22 - "Panther Visuals Dashboard — Phase 1 Audit Report"
Cohesion: 0.07
Nodes (29): 10. Phase 1 Decision: **PASS** — Progression to Phase 2 Permitted, 1. Executive Summary, 2. Baseline Test Results, 3. Role and Permission Matrix, 4. Existing Financial Logic Documentation, 5. Data Model and Migration Risks, 6. Commission Calculation Decision (PENDING — Must Not Be Guessed), 7. Data Migration Risks (+21 more)

### Community 23 - "requestSecurity.test.mjs"
Cohesion: 0.11
Nodes (22): establishSession(), isProductionSession, secret, attemptKey(), attempts, clearLoginFailures(), csrfOriginProtection(), loginRateLimit() (+14 more)

### Community 24 - "global-orchestrator/package.json"
Cohesion: 0.09
Nodes (22): bin, panther-orchestrator, dependencies, description, devDependencies, keywords, license, main (+14 more)

### Community 25 - "Project.js"
Cohesion: 0.12
Nodes (15): clientSchema, commissionHistorySchema, editorPaymentHistorySchema, editorPayoutSchema, feedbackSchema, managerCommissionSchema, paymentSchema, payoutSchema (+7 more)

### Community 26 - "Workflow Coverage"
Cohesion: 0.10
Nodes (20): 10. 404 Handling (1 test) ✅, 11. Regression Fixes (3 tests) ✅, 1. Authentication (8 tests) ✅, 2. Sidebar Navigation (2 tests) ✅, 3. Project Creation (3 tests) ✅, 4. Projects List (4 tests) ✅, 5. Admin Views (10 tests) ✅, 6. Owner Views (2 tests) ✅ (+12 more)

### Community 27 - "requireAdmin"
Cohesion: 0.23
Nodes (18): Critical (0 issues), attachUser(), requireAdmin(), requireAuth(), requireEditor(), requireOwner(), Authorization changes, D. Bug and repair history (+10 more)

### Community 28 - "bankDetails.js"
Cohesion: 0.21
Nodes (14): ACCOUNT_NUMBER_PATTERN, applyBankDetails(), clean(), describeBankStorageRequirement(), IFSC_PATTERN, INDIAN_MOBILE_PATTERN, maskAccountNumber(), serializeBankDetailsForDisplay() (+6 more)

### Community 29 - "start-server.mjs"
Cohesion: 0.14
Nodes (9): connectDb(), Tutorial, tutorialSchema, cleanupTestData(), app, __dirname, __filename, server (+1 more)

### Community 31 - "pantherPhases.test.mjs"
Cohesion: 0.18
Nodes (15): assetSchema, Client, clientSchema, driveLinkSchema, escapeRegex(), migrate(), check(), __dirname (+7 more)

### Community 32 - "Orchestrator"
Cohesion: 0.18
Nodes (5): orchestrator, CLI Commands (all tested), Orchestrator, 8. Global Orchestrator Validation, Orchestrator Status: **VERIFIED** — Can manage this development request.

### Community 33 - "✅ Completed"
Cohesion: 0.13
Nodes (14): Admin Review & Feedback Loop, Backend Architecture Redesign, Branding Integration, Client Feedback Iteration, ✅ Completed, ✅ Completed, Completion & Payment, 🔜 Current Phase (+6 more)

### Community 34 - "Step-by-Step Deployment Sequence"
Cohesion: 0.14
Nodes (13): Checklist Before Merging to Main, Deployment Sequence — PantherVisuals Dashboard Performance Optimisation, Prerequisites (must be satisfied before running this sequence), Rollback Procedure, Step 1: Verify the build and harness, Step 2: Smoke test against the isolated harness, Step 4: Start the application, Step 5: Smoke test critical routes (+5 more)

### Community 36 - "G. Remediation strategy"
Cohesion: 0.17
Nodes (11): G. Remediation strategy, P0 — Critical (the app is slow because of these), P1 — High impact, P2 — Medium impact, P3 — Optional / hygiene, Files touched, Result, Stage 1 — Database Query Optimisation (+3 more)

### Community 37 - "Stage 6 — Integration and Regression Report"
Cohesion: 0.17
Nodes (11): API contract checks, Manual verification performed, New tests, Not verified (documented limitations), Permission regression checks, Responsive / layout checks, Role coverage exercised by the suite, Stage 6 — Integration and Regression Report (+3 more)

### Community 38 - "Global Orchestrator — Final Verification Report"
Cohesion: 0.18
Nodes (10): Cleanup Completed, Commands to Operate the System, End-to-End Acceptance Test, Global Orchestrator — Final Verification Report, Key Features Implemented, OpenCode Integration, Orchestrator Implementation, Original Application Integrity (+2 more)

### Community 39 - "Orchestrator Status"
Cohesion: 0.18
Nodes (10): Active tasks, Current state, Failed tests, Last successful benchmark, Modified files, Orchestrator Status, Pending approvals, Safety attestation (+2 more)

### Community 40 - "Production Deployment Checklist"
Cohesion: 0.18
Nodes (10): 0. Preconditions, 1. Environment variables, 2. Dependency change, 3. Deployment, 4. Post-deploy smoke test (5 minutes), 5. Indexes (separate, explicit approval), 6. Cache/edge considerations, 7. Rollback trigger and procedure (+2 more)

### Community 41 - "Stage 4 — Server-side Pagination and Rendering"
Cohesion: 0.18
Nodes (10): `/admin/editor-payments`, `/admin/payment-status`, `/admin/profits`, `/admin/projects`, `/admin/workspace`, `/editor/projects`, Files touched, Result (+2 more)

### Community 42 - "pageHref"
Cohesion: 0.29
Nodes (10): Page size, `tests/unit/pagination.test.mjs` (4 tests), 1. Pagination Correctness (page boundaries, filters, search, sorting, empty results), 9. Error Handling, Malformed Query Parameters, and Missing Fields, DEFAULT_PAGE_SIZE, normalizeQuery(), normalizeTutorialInput(), pageHref() (+2 more)

### Community 43 - "Panther Visuals Dashboard — Recovery and Baseline Report"
Cohesion: 0.18
Nodes (10): 1. Repository state found at handover, 2. Previous agent changes discovered, 5. Changes preserved, repaired, reverted, 6. Verified baseline, 7. Environment and orchestrator findings, 8. Baseline completion decision, 9. Blockers carried forward, Panther Visuals Dashboard — Recovery and Baseline Report (+2 more)

### Community 45 - ".status"
Cohesion: 0.20
Nodes (9): F. Infrastructure versus application, RC-6 — Missing / mismatched indexes cause collection scans and in-memory sorts, 2. Dashboard counters in one pass, 3. Editor workload N+1 removed, 4. Financial summary reuses the existing maths on a projection, 5. `/admin/analytics` no longer loads every project, 6. Duplicate statement removed from `/admin/projects`, What changed (+1 more)

### Community 47 - "Orchestrator Rules"
Cohesion: 0.22
Nodes (8): 0. Pre-flight: read the graph, not the repo, 1. Build rules, 2. Test rules, 3. Git rules, 4. History rules, 5. Token discipline, 6. Stop conditions, Orchestrator Rules

### Community 48 - "Panther Global Orchestrator"
Cohesion: 0.22
Nodes (8): Architecture, CLI Commands, Features, OpenCode Integration, Panther Global Orchestrator, Quick Start, Security, State Persistence

### Community 50 - "Orchestrator Rules"
Cohesion: 0.22
Nodes (8): 0. Pre-flight: read the graph, not the repo, 1. Build rules, 2. Test rules, 3. Git rules, 4. History rules, 5. Token discipline, 6. Stop conditions, Orchestrator Rules

### Community 51 - "What changed"
Cohesion: 0.22
Nodes (8): 1. Dashboard data assembly collapsed into one parallel batch, 2. Shared pagination contract, 3. Search moved into the query, 5. Parallelised independent awaits, Files touched, Result, Stage 2 — Backend Optimisation, What changed

### Community 52 - "Test Results Log"
Cohesion: 0.22
Nodes (8): Integration tests (real HTTP + real Express app + isolated MongoDB), Performance, Playwright tests, Security checks, Startup / build checks, Test Results Log, Unit tests, Unverified / remaining (this session)

### Community 53 - "Classification Detail"
Cohesion: 0.25
Nodes (7): Classification Detail, Critical Issues Report — PantherVisuals Dashboard Performance Optimisation, Final Classification, Low (42+ individual findings), Medium (2 issues), Residual Known Issues (Pre-existing, Not Introduced by This Optimisation), Summary

### Community 55 - "Stage 5 — Index Recommendations"
Cohesion: 0.25
Nodes (7): Migration plan (production, requires approval), Proposals, Replacement, not addition, Stage 5 — Index Recommendations, Verification recipe (safe, read-only), What this does not fix, Write-cost analysis

### Community 56 - "Production Readiness Audit — PantherVisuals Dashboard Performance Optimisation"
Cohesion: 0.25
Nodes (7): 10. Performance with 120, 1,200, and Larger Synthetic Datasets, 5. MongoDB Query Correctness and Index Dependencies, 6. Compression and Static Asset Caching Behaviour, 7. Socket.IO Authentication and Notification Behaviour, GO / NO-GO Recommendation, Overall Risk Assessment, Production Readiness Audit — PantherVisuals Dashboard Performance Optimisation

### Community 58 - "approval-manager.js"
Cohesion: 0.38
Nodes (5): APPROVALS_DIR, ensureApprovalsDir(), isDestructiveOperation(), recordApproval(), requiresApproval()

### Community 59 - "Performance Baseline"
Cohesion: 0.29
Nodes (6): Baseline browser (cold cache, loopback Chromium, 1440×900), Baseline data-integrity invariants, Baseline results — 1,200 projects (local, loopback, `NODE_ENV` unset), Baseline tests, How the baseline was produced, Performance Baseline

### Community 62 - "Before / After Benchmarks"
Cohesion: 0.33
Nodes (5): Against the mission's acceptance targets, Before / After Benchmarks, Browser (cold cache, loopback Chromium, 1440×900), Honest caveats, Server response

### Community 63 - "Rollback Guide"
Cohesion: 0.33
Nodes (5): Commits, Data safety, Rollback Guide, Runtime rollback without a redeploy, Verification after any rollback

### Community 64 - "cloudinary.js"
Cohesion: 0.40
Nodes (3): menuImageStorage, cloudinary, multer-storage-cloudinary

### Community 66 - "devDependencies"
Cohesion: 0.40
Nodes (5): devDependencies, mongodb-memory-server, nodemon, @playwright/test, @types/node

### Community 67 - "scripts"
Cohesion: 0.50
Nodes (4): scripts, dev, seed, start

## Knowledge Gaps
- **7 isolated node(s):** `@dietrichgebert/ponytail`, `ejs`, `multer`, `razorpay`, `resend` (+2 more)
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 602 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **14 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `Orchestrator` connect `Orchestrator` to `.constructor`, `orchestrator.js`, `.status`?**
  _High betweenness centrality (0.112) - this node is a cross-community bridge._
- **Are the 18 inferred relationships involving `computeFinancialSummary()` (e.g. with `Critical (0 issues)` and `High (0 issues)`) actually correct?**
  _`computeFinancialSummary()` has 18 INFERRED edges - model-reasoned connections that need verification._
- **What connects `@dietrichgebert/ponytail`, `ejs`, `multer` to the rest of the system?**
  _7 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `mongoose` be split into smaller, more focused modules?**
  _Cohesion score 0.09176788124156546 - nodes in this community are weakly interconnected._
- **Why does `computeFinancialSummary()` connect `utils/workflow.js` to `routes/admin.js`, `server.js`, `requireAdmin`, `Stage 4 — Server-side Pagination and Rendering`, `.status`, `Panther Visuals Dashboard — Global Orchestrator Implementation Report`, `Performance Baseline`?**
  _High betweenness centrality (0.098) - this node is a cross-community bridge._
- **Are the 12 inferred relationships involving `getDashboardCounts()` (e.g. with `Critical (0 issues)` and `Step 3: Apply configuration changes (code already committed)`) actually correct?**
  _`getDashboardCounts()` has 12 INFERRED edges - model-reasoned connections that need verification._
- **Should `routes/admin.js` be split into smaller, more focused modules?**
  _Cohesion score 0.11942959001782531 - nodes in this community are weakly interconnected._