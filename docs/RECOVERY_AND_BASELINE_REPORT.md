# Panther Visuals Dashboard — Recovery and Baseline Report

Date: 2026-12-07
Scope: mandatory Phase Zero recovery and repository audit before new feature work.

## 1. Repository state found at handover

Git status before any new edit:

```
 M AGENTS.md
 M middleware/auth.js
 M models/User.js
?? .clinerules/
?? .kimi-code/
?? FINAL_ORCHESTRATOR_IMPLEMENTATION_REPORT.md
?? PHASE_1_AUDIT_REPORT.md
?? global-orchestrator/
?? graphify-out/
?? test_results.md
```

Graph report `graphify-out/GRAPH_REPORT.md` was built from `64ab2e24` and used for orientation. Head at audit time was `64ab2e2`.

## 2. Previous agent changes discovered

Only three tracked files were modified by the previous agent. No feature routes, models, views, or tests had been added.

| File | Change | Classification |
|---|---|---|
| `models/User.js` | Added `isManager` boolean and `managerStatus` enum | Incorrect / redundant |
| `middleware/auth.js` | Added `requireOwner` middleware | Correct direction, incomplete |
| `middleware/auth.js` | Added unused `canManageManagers(user)` helper | Incomplete / unused |

The previous agent's `FINAL_ORCHESTRATOR_IMPLEMENTATION_REPORT.md` claimed all five phases were implemented, but its own wording says the code changes were "described, not applied." Independent inspection confirmed that:

- No Manager management routes existed.
- No commission schema or routes existed.
- No payment responsibility fields existed.
- No financial dashboard route or view existed.
- No bank-detail fields or editor profile changes existed.
- No feature tests had been added.
- Only 36 pre-existing unit tests existed.

The report's PASS declarations were therefore not evidence of working code.

## 3. User model decision

`isActive` (Boolean) and `disabledAt` (Date) already implement account activation for every role, and `attachUser`, `requireAuth`, and the login route all enforce `isActive === false`.

- Manager deactivation therefore reuses `isActive: false` + `disabledAt`.
- `managerStatus` was removed; it duplicated existing activation state and introduced a second source of truth.
- `isManager` was removed. Manager is the existing technical role `role: "admin"`; a second flag would allow contradictory states and could accidentally grant or remove Manager semantics. This project already treats `admin` as the JR Admin/Manager role throughout routes and views.

## 4. Authentication middleware review

Current behavior after recovery:

| Middleware | Rule | Result |
|---|---|---|
| `requireAuth` | session + active user | redirect to `/login` |
| `requireAdmin` | `role` is `admin` or `owner` | redirect for HTML, 403 JSON for direct API |
| `requireEditor` | `role` is `editor` | redirect to `/` |
| `requireOwner` | `role` is `owner` | redirect for HTML, 403 JSON for direct API |

`requireOwner` was preserved and hardened (JSON 403). The unused `canManageManagers` helper was replaced by route-level `requireOwner`; no second authorization path exists.

## 5. Changes preserved, repaired, reverted

### Preserved
- All existing routes, views, utilities, tests, and financial logic.
- Existing 36 unit tests.
- Existing Playwright specs.
- Previously added `graphify-out/`, `global-orchestrator/`, and earlier audit documents (untouched, not trusted as evidence).

### Repaired
- `requireOwner`: returns a real 403 for JSON/API requests while keeping the HTML redirect convention.
- `requireAdmin`: same JSON 403 behavior, so direct API calls from Editors/unauthorized users are rejected explicitly.

### Reverted
- `models/User.js`: removed `isManager` and `managerStatus` (demonstrably redundant).
- `middleware/auth.js`: removed unused `canManageManagers`.

No blanket reset, checkout, or clean was executed. `.env`, credentials, user data, and unrelated files were not read or modified.

## 6. Verified baseline

Commands and actual results before new features:

```
node --test tests/unit/*.test.mjs
tests 36 / pass 36 / fail 0 / exit 0
```

Application startup was later verified repeatedly by the integration harness and the Playwright harness (real `server.js` + isolated MongoDB). Both connect and serve HTTP 200 responses.

Playwright was not run by the previous agent. The pre-existing suite was executed during this recovery and initially showed 96/98 passing. The two failures were fixture drift, not product regressions:

1. `tests/setup/seed.mjs` does not create `inactive@test.com`, while `workflow.spec.mjs` expects that account.
2. `tests/setup/seed.mjs` seeds `https://drive.google.com/test`, while `workflow.spec.mjs` expects `https://drive.google.com/standard`. The older `tests/setup/seed-and-start.mjs` has the matching fixtures.

The E2E harness (`tests/run-e2e.mjs`) now aligns those fixtures with the assertions. The assertions themselves were not weakened. After alignment, all 98 pre-existing Playwright tests pass, plus 4 new UI tests.

## 7. Environment and orchestrator findings

- Node `v26.13.1`, Playwright `1.60.0`, Chromium installed.
- `mongodb-memory-server` works locally.
- No `build`, `lint`, `test`, or `start:test` npm scripts exist; verification uses direct commands.
- `global-orchestrator` is wired to an OpenCode adapter (`src/agents/opencode-adapter.js`). It is not agent-independent, so it was not used to implement this work and was not modified, as required.
- The repository has no ESLint configuration.

## 8. Baseline completion decision

**Phase Zero: PASS.**

The repository was understood, redundant changes were removed, the correct auth helper was preserved, and the baseline suite was independently verified. Safe to begin feature work.

## 9. Blockers carried forward

1. **Commission calculation method is unconfirmed** (fixed vs percentage vs both). Only rate-agnostic architecture and explicit Owner-entered amounts are implemented; no value is calculated.
2. **Manager financial visibility beyond existing Admin policy** is a product decision. The new consolidated dashboard is Owner-only; the pre-existing `/admin/profits` page for the Admin role was preserved.
3. **`BANK_DETAILS_KEY` must be provisioned** before account numbers can be saved.
4. **Production dependency audit reports 14 known vulnerabilities** (1 moderate, 11 high, 2 critical), all pre-existing and untouched by this work.
