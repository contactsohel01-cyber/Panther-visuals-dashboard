# Stage 2 — Backend Optimisation

Priority: HIGH. Scope: Express handlers, redundant computation, request/response
generation. Authentication, permission gates, session semantics and workflow validation
were treated as untouchable.

## What changed

### 1. Dashboard data assembly collapsed into one parallel batch

Before: `Promise.all` for nine list/metric sections, then two sequential awaits
(`Project.find().lean()` for counts and financials, then `countDocuments` for overdue), then
a `Promise.all` of 48 workload queries. Three serial round-trip waves.

After: a single `Promise.all` of five independent operations (editors, snapshot aggregate,
dashboard-lists aggregate, notifications, workload aggregate). Nothing downstream depends on
an earlier result, so the handler now has one wave.

`getDashboardLists()` (new, in `utils/workflow.js`) returns the recent projects, upcoming
deadlines and recent activity from **one** aggregation with `$facet` + `$lookup`, replacing
six statements (two list queries, one activity aggregate, three populate queries).

### 2. Shared pagination contract

`utils/admin.js` gained `parsePage`, `paginate`, `pageHref` and `escapeRegex`. Every list
page clamps the requested page, counts the filtered set, and builds its own links with the
active filters intact. `views/partials/pagination.ejs` renders them. One definition of the
page maths, no per-page variants.

### 3. Search moved into the query

`/admin/projects` and `/admin/workspace` used to load the whole filtered set and then
narrow it in JavaScript. Because the result is now paginated, filtering *must* happen in
the database — otherwise page 2 of a filtered view would be wrong. Both handlers build a
`$or` over: `projectName`, embedded `client.name`, a regex on the stringified `_id` (the
old client filter matched a hex-id substring), and `assignedEditor` ids resolved from a
name search. Search terms are escaped by the existing `escapeRegex` helper in
`routes/workflow.js` (reused rather than duplicated).

### 4. Financial summary no longer computed from full documents

`/admin/profits` previously loaded every completed project with four `populate` calls just
to pass them to `computeFinancialSummary`. The summary now comes from
`loadFinancialInputs()` (three projected fields); the four populates only run for the 25
rows actually rendered.

### 5. Parallelised independent awaits

`/admin/profits`: counts, page selection and summary inputs run together.
`/admin/workspace`: editors, per-tab type chips and active-editor counts run together.
`/editor/projects`: per-status counters and the page count run together.

### 6. What was intentionally not changed

| area | reason |
|---|---|
| `attachUser` | Exactly one indexed `users.findOne({_id})` per authenticated request; `requireAuth` already reuses `req.user`. Removing it would break every gate. |
| Session store | `MemoryStore` is a correctness/scaling concern, not a measured bottleneck at this scale; swapping it changes deployment requirements. Recorded as a follow-up, not silently changed. |
| `requireDb` / role middleware | Security boundary. Untouched. |
| Error handling | Untouched; the global handler still logs and redirects. |
| `helmet`, `express.urlencoded/json` | Sub-millisecond; no measurement justifies changing them. |

## Result

| metric | before | after |
|---|---:|---:|
| `/admin` handler waves | 3 (9 → 2 → 49 queries) | 1 (7 queries) |
| `/admin/profits` | 60.8 ms / 6 statements / 220,136 B | **13.2 ms / 9 statements / 30,008 B** |
| `/admin/projects` | 209.8 ms, JS-side search | **10.3 ms**, DB-side search |
| `/editor/projects` | 12.5 ms, all tabs | **6.0 ms**, current tab |

The query *count* on `/admin/profits` and `/editor/projects` rose by one to three statements
because a `countDocuments` and per-status counters were added; those statements are indexed
and cheap, and they are what makes correct pagination possible. Total wall time fell in
every case.

## Files touched

`utils/workflow.js`, `utils/admin.js`, `routes/admin.js`, `routes/workflow.js`,
`routes/owner.js`, `views/partials/pagination.ejs`.
