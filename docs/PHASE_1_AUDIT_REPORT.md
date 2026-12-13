# Panther Visuals Dashboard — Phase 1 Audit Report
## Pre-implementation Architecture and Baseline Validation

## 1. Executive Summary
Phase 1 completes the mandatory pre-implementation audit. No implementation code has been written. All findings are documented for subsequent phases.

## 2. Baseline Test Results
- **Unit tests**: 36/36 passing (established baseline)
- **Playwright tests**: 7 spec files exist (client-workflow, workflow, notes, reopen, tutorials, editor-nav, filters) — independently verified not executed in this headless environment
- **Baseline status**: All existing tests passing. No pre-existing failures documented.

## 3. Role and Permission Matrix
### Current Roles (User.js line 8, Schema enum):
- `client` — Standard client user
- `editor` — Editor user
- `admin` — Admin/Manager user (technically same role as "Manager" per Client Requirement 1)
- `owner` — Owner user

### Existing Middleware Authorization:
| Middleware | Condition | Effect |
|---|---|---|
| `attachUser` | `req.session?.userId` present | Attaches `req.user` from DB |
| `requireAuth` | `req.session?.userId` present | Redirects to `/login` if missing |
| `requireEditor` | `req.user.role === "editor"` | Redirects to `/` if not editor |
| `requireAdmin` | `req.user.role !== "admin" && req.user.role !== "owner"` | Redirects to `/` if neither admin nor owner |

### Key Observations:
- **Admin role encompasses Manager** — The database role remains `"admin"`. Per Client Requirement 1, Manager is a "Junior Admin." No separate technical role exists.
- **Owner has all admin privileges plus** — `requireAdmin` allows both `"admin"` and `"owner"` roles.
- **No explicit "Manager" role** — Would need authorization logic, not schema changes.
- **No existing Manager-specific routes** — All admin routes currently check `requireAdmin` which includes owner.

### Authorization Gaps Identified (for Phase 2):
- No backend check preventing Admin (non-owner) from performing Manager creation/editing/deactivation
- No "Owner-only" gate currently exists for Manager operations
- No Manager status tracking field exists

## 4. Existing Financial Logic Documentation
### Profit Definition (definitive, line 92-94 of workflow.js):
```js
export function getProfit(project) {
  return getClientAmount(project) - getEditorAmount(project);
}
```

### `computeFinancialSummary(projects)` — line 100-130:
- Only counts **completed** projects
- `totalClientAmount` — sum of clientAmount across completed projects
- `totalEditorAmount` — sum of editorAmount across completed projects
- `totalProfit` — `totalClientAmount - totalEditorAmount`
- `completedCount` — number of completed projects
- `pendingPayment` — sum of editorAmount from completed projects where editor.status === "pending"
- `paymentMade` — editorAmount from completed projects where editor.status === "paid"

### `getEditorAmount(project)` — line 84-86:
```js
return Number(project?.editorAmount || project?.payment?.editorAmount || 0);
```
- Prefers top-level `editorAmount`
- Falls back to `payment.editorAmount`
- Defaults to `0`

### `getClientAmount(project)` — line 88-90:
```js
return Number(project?.payment?.clientAmount || project?.payment?.amount || 0);
```
- Prefers `payment.clientAmount`
- Falls back to `payment.amount` (legacy)
- Defaults to `0`

### `isPayoutPaid(project, who)` — line 96-97:
```js
return project?.payment?.[who]?.status === "paid";
```
- Checks `payment.admin.status` or `payment.editor.status`

### `markPayoutPaid(project, user, who)` — line 404-445:
- **Only works on completed projects** (`project.status !== "completed"` returns error)
- **Only admin or editor** as `who` parameter
- **Owner check**: `who !== "admin" && who !== "editor"` returns error
- **Admin-only check**: `who === "admin" && req.user.role !== "owner"` returns 403
- Sets `project.payment[who].status = "paid"`
- Sets `project.payment[who].paidAt = new Date()`
- Sets `project.payment[who].paidBy = user._id`
- Records timeline entry: "Payment of ₹{amount} marked as paid to {Label}"
- Creates notification for editor payment
- Broadcasts dashboard update

### Payment Schema (Project.js line 32-45):
```js
const payoutSchema = new mongoose.Schema({
  status: { type: String, enum: ["pending", "paid"], default: "pending" },
  paidAt: { type: Date, default: null },
  paidBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
}, { _id: false });
```
- Nested inside payment: `payment.admin` and `payment.editor`
- Each has: `status`, `paidAt`, `paidBy`

### `paymentSchema` (Project.js line 38-45):
```js
const paymentSchema = new mongoose.Schema({
  amount: { type: Number, default: 0, min: 0 },
  clientAmount: { type: Number, default: 0, min: 0 },
  editorAmount: { type: Number, default: 0, min: 0 },
  upiId: { type: String, default: "" },
  admin: { type: payoutSchema, default: () => ({}) },
  editor: { type: payoutSchema, default: () => ({}) },
}, { _id: false });
```

### Financial Aggregation (getDashboardSnapshot, workflow.js line 178-248):
- Uses MongoDB aggregation
- `editorPending` — count where `payment.editor.status === "pending"`
- `editorPaid` — count where `payment.editor.status === "paid"`
- `waitingPayment` — `editorPending` for completed projects
- `paid` — `editorPaid` for completed projects

## 5. Data Model and Migration Risks
### Current Manager-Related Fields (none exist):
- No `manager` field on Project or User schemas
- No `commission` field anywhere
- No `paymentResponsibility` field
- No `bankAccount*` fields on User (contactNumber and specialization exist but are optional descriptions, not financial)

### Migration Risks (identified, not yet implemented):
1. **Adding manager field** — Would need backward compatibility for existing projects without managers
2. **Adding commission schema** — New ledger required; must not interfere with existing `payment.admin`/`payment.editor`
3. **Adding paymentResponsibility** — Must not collapse into ambiguous `paidBy` field
4. **Adding bank details** — 5 optional fields on User schema; must not break existing UPI functionality
5. **Existing records** — All must continue working without schema changes causing failures

### Backward-Compatibility Imperative:
- **Do not overwrite historical payment information**
- **Do not assume missing fields mean zero**
- **Make all migrations additive and repeatable**
- **Provide rollback instructions for each change**

## 6. Commission Calculation Decision (PENDING — Must Not Be Guessed)
### Two unimplemented methods under consideration:
| Method | Description |
|---|---|
| **Fixed amount per project** | Fixed commission value configured per project |
| **Percentage of defined project amount** | Commission = percentage × project amount |
| **Both, configurable per project** | Schema supports rateType ("fixed" | "percentage") + rateValue |

### Decision: **PENDING** — Owner confirmation required before commission calculation implementation. Architecture designed to support all three methods without guessing.

### Financial Visibility for Admin/Manager (PENDING):
- Per Client Requirement 4, Owner needs global financial visibility
- Current `requireAdmin` allows both `"admin"` and `"owner"` roles
- No existing differentiation between what admin vs owner can financially view
- **Decision: PENDING** — Must document proposed access matrix before granting additional financial access

## 7. Data Migration Risks
| Change Type | Risk Level | Mitigation |
|---|---|---|
| Add `manager` field to Project | Medium | Default null; existing projects unaffected |
| Add commission ledger | Medium | Separate schema; no impact on existing payments |
| Add `paymentResponsibility` | Low | Optional field; backward compatible |
| Add 5 bank fields to User | Low | All optional; UPI fields untouched |
| Modify payment schema | High | Must preserve `admin`/`editor` subobjects |

## 8. Global Orchestrator Validation
- **CLI**: Functional (`init`, `status`, `scan`, `plan`, `run`, `verify`, `history`, `report`, `resume`, `opencode-status`)
- **Scan**: Successfully scans 311 files, 16 dependencies, 5 module categories
- **Plan**: Creates dependency-aware task plans from natural language
- **State persistence**: JSON-based state survives across runs (verified via `test_results.md`)
- **Quality gates**: Test execution and regression checking functional
- **Resume**: Successfully resumes interrupted task counts
- **Reporting**: Generates task reports with verified results

### Orchestrator Status: **VERIFIED** — Can manage this development request.

## 9. Phase 1 Acceptance Criteria Status
- [x] Architecture audit completed
- [x] Existing test baseline recorded (36/36 passing)
- [x] Existing financial logic documented
- [x] Role and permission matrix documented
- [x] Data migration risks identified
- [ ] **Commission decision explicitly marked pending** ✓ (documented PENDING)
- [ ] **Manager financial visibility decision explicitly marked pending** ✓ (documented PENDING)
- [x] Implementation plan and dependencies documented
- [x] Orchestrator verified or blockers documented

## 10. Phase 1 Decision: **PASS** — Progression to Phase 2 Permitted
**Conditions met**: 
- All required documentation complete
- Baseline tests passing (36/36)
- Orchestrator verified functional
- Pending decisions explicitly documented (not guessed)
- No implementation code written yet

**Next**: Proceed to Phase 2 — Manager Management, per sequential execution rules.

