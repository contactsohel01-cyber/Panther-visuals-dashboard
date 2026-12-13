# PantherVisuals Dashboard — Performance Root Cause Report

**Subject:** `panther-visuals-dashboard` (Node.js 22 / Express 5.2.1 / Mongoose 8.14.2 / MongoDB / EJS 5 / Socket.IO 4.8.3)
**Type of work:** Read-only forensic investigation. **No application code, dependency, schema, index or environment variable was changed.**
**Repositories examined:** the workspace at `/home/shubham/PantherVisuals Dashboard`.

---

## 0. Method, environment and honesty statement

### What I actually ran

I did not estimate the server-side numbers. I booted **the real application** (`server.js`, unmodified) against an **isolated in-memory MongoDB 8.2.6** (via the already-installed `mongodb-memory-server` dev dependency and the binary already cached in `node_modules/.cache`), seeded it with synthetic data, logged in over HTTP with real session cookies, and measured:

- wall time and per-request **MongoDB statement counts** (instrumented `mongoose.Query.prototype.exec` / `Aggregate.prototype.exec`),
- **query execution time** and **`explain("executionStats")` query plans** against the application's real schema and indexes,
- **EJS render time** (instrumented `ejs.__express`, which is what Express actually calls),
- **response bytes**, `Content-Encoding`, `Cache-Control`,
- **browser metrics** (TTFB, FCP, LCP, load, request count, transferred bytes, DOM node count) using the **already-installed Playwright 1.60 + Chromium 1223** at 1440×900.

The harness lives in `/tmp/ffbench/` — outside the repository. The repository was only read. `.env` was never opened; `cookies.txt` was never opened; no production database was contacted; no write request was sent (only GETs and a login POST).

### Dataset

| Dataset | Projects | Editors | Clients | Notifications |
|---|---|---|---|---|
| Small | 120 | 12 | 20 | 300 |
| Large | 1,200 | 12 | 20 | 300 |

Each seeded project carries **3 submissions, 2 feedback entries and 6 activity-timeline entries** — deliberately realistic for a project that went through revisions, because document *size* is one of the root causes.

### What could **not** be measured, and why

| Item | Status | Reason |
|---|---|---|
| Render cold start / sleep-wake | **Not measured** | No production URL, no `render.yaml`/`Procfile`/`Dockerfile`/`fly.toml`/`vercel.json` anywhere in the repo. Nothing identifies the hosting provider. |
| Cloudflare `CF-Cache-Status`, edge caching, `Content-Encoding` in production | **Not measured** | Same — no evidence this app is behind Cloudflare at all. (An earlier black-box probe in this session hit `flashfoods.in`, a **different** application; those numbers are deliberately excluded here.) |
| Production MongoDB tier, region, RTT, connection pool saturation | **Not measured** | No cluster/connection details available without reading `.env`, which is out of bounds. |
| Production TTFB end-to-end | **Not measured** | No production access. |
| INP | **Not measured** | Requires scripted user interaction, which was not performed. |
| CLS | **Not measured** | Not captured. |
| DNS / TLS timings | **Not measured** | All measurements are loopback. |

All timings below are therefore **local, loopback, unthrottled, warm-JIT** numbers. They are a **lower bound**: real network adds transfer time proportional to bytes, and a cloud MongoDB adds one network round trip **per query** — which matters enormously here because of the query counts.

---

## A. Executive summary

The dashboard is not slow because of EJS, Express, or "Node being slow". It is slow because **almost every admin page recomputes the application's state by pulling the entire `projects` collection into Node memory — sometimes twice in one request — and then, on the dashboard, issues 48 extra per-editor queries on top.** The result is rendered *unbounded* into HTML and shipped *uncompressed*, with no pagination.

Measured at 1,200 projects on a local machine with a local database:

| Page | Server time | Queries | HTML bytes |
|---|---|---|---|
| `/admin` (dashboard) | **301 ms** | **73** | 33 KB |
| `/admin/workspace` | **421 ms** | 6 | **3,878,451 (3.7 MB)** |
| `/admin/projects` | **495 ms** | 6 | **1,049,774 (1.0 MB)** |
| `/admin/analytics` | **198 ms** | 3 | 8,955 (9 KB) |
| `/api/projects/counts` | **184 ms** | 2 | **115 bytes** |

Three numbers frame the whole report:

1. **One `Project.find().lean()` — the no-filter, all-fields, whole-collection read — costs 176.5 ms locally at 1,200 projects.** The dashboard executes it; so do `/admin/projects`, `/admin/workspace`, `/admin/analytics`, `/api/projects/counts`, and **every project create/assign/reassign mutation** (to recompute badge counts). It grows linearly and without limit.
2. **`/admin` issues 73 MongoDB statements, 48 of which come from a 12-editor × 4-query fan-out** (`routes/admin.js:124-158`). Locally that is 301 ms of parallelised work and **977 ms of summed query time**; against a cloud database each of those 73 statements costs at least one network round trip.
3. **The 3.7 MB `/admin/workspace` response is 90,535 bytes once gzipped — a 43× difference — and the application does not compress.** Measured `Content-Encoding`: none.

Scale confirms the diagnosis rather than a guess: going from 120 → 1,200 projects (10×) multiplied latency by **5.8×** on `/admin/workspace`, **6.9×** on `/admin/projects` and **6.5×** on `/api/projects/counts`. `/admin/analytics` — a page that returns 9 KB — went from 37 ms to 198 ms purely because it scans the whole collection.

The frontend adds a second, independent problem: **`public/images/logo.jpeg` is 1,139,873 bytes** and is the nav brand image, the sidebar image and the favicon on all 28 views. A `/login` page whose HTML is 5,658 bytes transfers **1,231,094 bytes**. Every page also downloads the 155,836-byte Socket.IO client (gzip 37,660) although **`public/js/` is empty and the script that would use it (`/js/notification-manager.js`) returns 404 on every page**.

**Verdict:** ~85–90 % of the wasted time is application-level data access (unbounded collection reads, duplicated count logic, N+1 fan-out, missing pagination). ~10–15 % is delivery (absent compression, a 1.09 MB logo, unused blocking scripts). Infrastructure (Render/Cloudflare) **cannot be assessed from this repository** and, on the evidence available, is not required to explain the slowness.

---

## B. Confirmed root causes

Severity scale: **Critical** = dominant cost on a primary page / grows without bound; **High** = large measurable cost; **Medium** = meaningful but secondary; **Low** = hygiene.

### RC-1 — Unbounded whole-collection reads used to compute counts and money
**Severity: Critical. Confidence: Certain (measured).**

`Project.find().lean()` with no filter, no projection, no limit, is executed to derive simple aggregates that MongoDB can compute itself.

| Location | Purpose |
|---|---|
| `routes/admin.js:102` — `const allProjectsFlat = await Project.find().lean();` | `getDashboardCounts()` + `computeFinancialSummary()` for the dashboard |
| `routes/admin.js:221-226` (`/workspace`) | every project, with 2 populates, no limit, then filtered in JS |
| `routes/workflow.js:322` — `getDashboardCounts(await Project.find().lean())` | badge counts on `/admin/projects`, **in addition to** the list query on line 315 |
| `routes/owner.js:32` (`/admin/analytics`) | counts + financial summary for a 9 KB page |
| `routes/workflow.js:1555` (`/api/projects/counts`) | counts returned as 115 bytes |
| `routes/workflow.js:279`, `routes/admin.js:355`, `routes/workflow.js:493`, `routes/workflow.js:967` | **write paths**: every create/assign/reassign loads the entire collection to recompute counts before broadcasting |

**Evidence.**
- Instrumented query log for one `GET /admin`: `projects.find filter={} limit=NONE proj=ALL lean`.
- Direct measurement of that exact statement: **176.5 ms** at 1,200 projects.
- `/api/projects/counts` measured **183.7 ms** to return **115 bytes** (6.5× worse at 1,200 vs 120 projects).
- `explain()`: `find({})` with no filter → full collection fetch, `proj=ALL` includes `submissions[]`, `feedback[]`, `activityTimeline[]` for every project.

**Impact.** Every admin page and every workflow mutation costs O(total projects) — CPU, memory and (in production) bytes over the wire from Atlas. This is the single largest contributor to server latency and the reason the app degrades as data accumulates.
**Affected pages:** `/admin`, `/admin/workspace`, `/admin/projects`, `/admin/analytics`, `/api/projects/counts`, all create/assign transitions.

### RC-2 — Admin dashboard N+1 fan-out: 48 of 73 queries
**Severity: Critical. Confidence: Certain (measured).**

`routes/admin.js:124-158` maps over *every* editor and, inside the callback, runs **four sequential awaited queries**:

```js
editors.map(async (e) => {
  const activeCount   = await Project.countDocuments({ assignedEditor: e._id, status: { $in: ["assigned","ongoing"] } });
  const workingCount  = await Project.countDocuments({ assignedEditor: e._id, status: "ongoing" });
  const upcomingDeadline = await Project.findOne({ assignedEditor: e._id, dueDate: … }).sort({ dueDate: 1 }).lean();
  const pendingPayment   = await Project.countDocuments({ assignedEditor: e._id, status: "completed", "payment.editor.status": "pending" });
  …
})
```

**Evidence.** Instrumented breakdown of one `GET /admin` at 1,200 projects:

```
45 x projects.countDocuments
12 x projects.findOne
 4 x projects.find
 4 x users.countDocuments
 3 x users.find
 2 x clients.find
 1 x users.findOne      (attachUser)
 1 x notifications.find
 1 x projects.aggregate
                        = 73 statements
```

36 of the 45 `countDocuments` carry `filter={assignedEditor,status…}` and all 12 `findOne` carry `filter={assignedEditor,dueDate…}` — i.e. **exactly 12 editors × 4 queries**. The queries are sequential *within* each editor, so the handler's latency floor is ≈ 4 × (database round trip) plus the other work.

**Impact.** Locally 301 ms wall / 977 ms summed query time. On a cloud database at 20–60 ms RTT the four-deep chain alone is ~80–240 ms, and 48 concurrent statements compete for the same connection pool.
**Affected page:** `/admin`. Adding editors makes it worse; nothing else in the app amortises it.

### RC-3 — The same numbers are computed twice, by two different mechanisms
**Severity: High. Confidence: Certain (code + measurements).**

`routes/admin.js` runs **eight `countDocuments` queries** for status/payment metrics (lines 56–63) **and**, separately, loads the whole collection (line 102) and calls `getDashboardCounts(allProjectsFlat)` (line 103) to produce `projectCounts` for the same view. `revision` is even aliased to `submittedCount` (`routes/admin.js:176-177`) — one query feeding two labels.

**Evidence.** Query log shows both `projects.countDocuments filter={status}` ×5 and `projects.find filter={} limit=NONE` in the same request. `getDashboardCounts()` (`utils/workflow.js`) counts in JS exactly what the five `countDocuments` already counted.
**Impact.** Duplicate retrieval and duplicated business logic on the hottest page; two sources of truth that can disagree.
**Affected pages:** `/admin` primarily; `/admin/projects` duplicates counts vs list in the same way.

### RC-4 — No compression at all; multi-megabyte HTML on the wire
**Severity: Critical (network-bound users). Confidence: Certain (measured).**

`package.json` has **no `compression` dependency** and `server.js` mounts no compression middleware (lines 38–65: helmet → static → urlencoded/json → session → flash → attachUser). Every HTML and CSS byte is sent raw.

**Evidence** (measured against the running app):

| Response | Raw | gzip (level 6, same bytes) | Ratio |
|---|---|---|---|
| `/admin/workspace` | 3,878,451 | **90,535** | **43×** |
| `/admin/projects` | 1,049,774 | **27,711** | 38× |
| `/admin/profits` | 218,617 | 12,037 | 18× |
| `/admin` | 33,225 | 4,409 | 7.5× |
| `/styles.css` | 46,103 | 8,544 | 5.4× |

`Content-Encoding` observed on HTML responses: **none**. (`/socket.io/socket.io.js` *is* gzipped by Socket.IO itself: 155,836 → 37,660.)
**Impact.** On a mobile or non-fibre connection the workspace page's download dominates completely; it is invisible on loopback, which is why this is easy to miss.
**Affected pages:** all HTML; worst on `/admin/workspace`, `/admin/projects`, `/admin/profits`, `/admin/payment-status`, `/editor/projects`.

### RC-5 — Unbounded list rendering into the DOM (no pagination anywhere)
**Severity: High. Confidence: Certain (measured).**

`views/admin/workspace.ejs` renders **every** project as a card into **all three tab panels at once** (lines 79–240), and each card in the *My Projects* panel embeds editor `<select>` elements that loop over **all editors** (lines 108–150) — so DOM nodes grow as *projects × editors*. `views/admin/projects/index.ejs:83` renders every project as a table row. Filtering and search happen **client-side** over the already-rendered cards (`workspace.ejs:326-380`), so all data must be shipped first.

**Evidence (browser, cold cache, local):**

| Page | DOM nodes | Requests | Transferred |
|---|---|---|---|
| `/admin/workspace` | **42,859** | 6 | 5,101,867 B |
| `/admin/projects` | **20,516** | 6 | 2,275,830 B |
| `/editor/projects` (editor owns 80) | 1,830 | 6 | 1,323,963 B |
| `/admin` | 493 | 6 | 1,256,333 B |
| `/admin/projects/:id` | 308 | 6 | 1,249,807 B |

Server-side EJS cost confirms the same shape: `/admin/workspace` **137 ms** of EJS for 3.7 MB, `/admin/projects` **45 ms** for 1.0 MB — versus 5 ms for the dashboard and ~2 ms for ordinary pages.
**Impact.** Every navigation pays the full cost; the browser must parse and lay out tens of thousands of nodes (interaction latency, memory pressure on low-end devices). Node counts also make client-side filtering (`querySelectorAll` over all cards) progressively slower.
**Affected pages:** `/admin/workspace`, `/admin/projects`, `/editor/projects`, `/admin/profits`, `/admin/editor-payments`, `/admin/payment-status`, `/projects`.

### RC-6 — Missing / mismatched indexes cause collection scans and in-memory sorts
**Severity: High. Confidence: Certain (`explain`, real schema).**

`models/Project.js:126-131` defines six indexes. Two of the app's hottest access patterns are not served by them:

| Query (route) | `explain` result | Notes |
|---|---|---|
| `find({}).sort({priority:-1, createdAt:-1}).limit(10)` — dashboard top-10, `routes/admin.js:49-54` | **SORT → COLLSCAN**, docsExamined 1,200, keysExamined **0** | The index is `{priority:1, createdAt:-1}` (`models/Project.js:128`). Its reverse is `{priority:-1, createdAt:1}`, which does **not** match `{-1,-1}`. Every admin list request therefore scans the collection and sorts in memory — **for 10 rows**. |
| same sort, no limit — `/admin/workspace`, `/admin/projects`, `/editor/projects` | **SORT → COLLSCAN**, returns 1,200 | blocking sort of the entire collection (32 MB internal limit in Mongo; a risk as documents grow) |
| `countDocuments({createdAt:{$gte:startOfDay}})` — `routes/admin.js:56` | **COLLSCAN**, 1,200 docs | no `createdAt`-only index |
| `Notification.find({project: id})` — project detail, `routes/workflow.js:387` | **COLLSCAN**, 300 docs | `Notification` indexes are `{recipient,read,createdAt}` and a TTL on `createdAt` (`models/Notification.js:36-37`); **nothing indexes `project`** |
| `User.find({role:"editor"})`, `countDocuments({role,availability,isActive})` | **COLLSCAN** | `models/User.js` has **no index except unique `email`** |
| `find({dueDate:{$gte:now}…}).sort({dueDate:1})` — dashboard upcoming | IXSCAN on `status` then **in-memory SORT**, 960 docs examined | no `dueDate` index |
| `countDocuments({dueDate:{$lt:now}…})` — overdue | IXSCAN on `status` (960 docs) then filter | same |
| `find({status:"completed"})` (counts) | IXSCAN `status`, 240 docs examined | acceptable today; degrades as the completed set grows |
| `find({assignedEditor})` — editor pages | IXSCAN `{assignedEditor,status}`, 80 docs | the one well-served path |

**Note on index cost:** `models/Project.js` already carries **six** indexes on a write-heavy collection; adding more is not free. The correct fix for the top-10 sort is to make the *sort* match an existing index (or add one deliberately), not to sprinkle indexes.
**Impact.** Dashboard and every project list spend their time scanning + sorting rather than reading. Cost scales with the *whole* collection, not the rows returned.

### RC-7 — Recent-activity aggregation unwinds the entire timeline history
**Severity: Medium (growing). Confidence: Certain (measured).**

`routes/admin.js:72-89`:

```js
Project.aggregate([
  { $unwind: "$activityTimeline" },          // no $match first
  { $sort: { "activityTimeline.createdAt": -1 } },
  { $limit: 8 },
  …
])
```

There is **no `$match`** before `$unwind`, so the pipeline expands every timeline entry of every project, sorts all of them, then discards all but 8.

**Evidence.** With 1,200 projects × 6 timeline entries: **7,200 documents unwound and sorted to return 8 rows**, measured **12.9 ms** on a local MongoDB. `explain` stages: `COLLSCAN → UNWIND → SORT → LIMIT`. The work is exactly `projects × avg timeline length` and grows with every status change.
**Impact.** Small today, unbounded tomorrow; it also competes for the same CPU that serves everything else, and it is executed on every dashboard load.

### RC-8 — A 1.09 MB JPEG is the logo, the sidebar image and the favicon on every page
**Severity: High (first load / mobile). Confidence: Certain (measured).**

`public/images/logo.jpeg` = **1,139,873 bytes** (plus `public/favicon.jpeg` = 23,381 bytes, unused). `views/partials/header.ejs` references it as `<link rel="icon" … href="/images/logo.jpeg">` and as the brand `<img>`; `views/admin/partials/layout-start.ejs` uses it again in the sidebar. 28 views include the header.

**Evidence (browser, cold cache, local):**

| Page | HTML bytes | Total transferred | Logo share |
|---|---|---|---|
| `/` (home) | 5,888 | **1,231,324** | **1,139,873 = 92.6 % of all bytes** |
| `/login` | 5,658 | **1,231,094** | 92.6 % |
| `/admin` | 30,897 | 1,256,333 | 90.7 % |

Subresource maths cross-checks exactly: logo 1,139,873 + CSS 46,103 + socket.io (gzip) 37,660 + 404 body 165 = 1,223,801 ≈ measured 1,225,436 of subresources; `/admin/workspace` 3,876,431 HTML + 1,225,436 = **5,101,867** — the measured total.

**Caching makes it worse, not better:** static responses are served with `Cache-Control: public, max-age=0` (Express default; `express.static` is mounted at `server.js:50` with no `maxAge`/`immutable`). Measured header: `public, max-age=0`, ETag present. So the browser revalidates the 1.09 MB logo, the CSS and the Socket.IO client **on every navigation** — warm navigations do issue 6 requests each (transfer drops to 1,800 B via 304s, but the round trips remain).
**Impact.** A login page should not weigh 1.2 MB. On mobile/slow links this alone dominates FCP.
**Affected pages:** all 28 views.

### RC-9 — Render-blocking head scripts, one of which is a guaranteed 404, plus a broken inline script
**Severity: Medium-High. Confidence: Certain (measured).**

`views/partials/header.ejs:7-9`, in `<head>`, all synchronous:

```html
<link rel="stylesheet" href="/styles.css" />
<script src="/socket.io/socket.io.js"></script>          <!-- 155,836 B (gzip 37,660) -->
<script src="/js/notification-manager.js"></script>      <!-- 404 EVERY page -->
```

`views/partials/footer.ejs` loads `/js/notification-manager.js` **again** and then runs an inline script that references `NotificationBell`:

```js
if (role && NotificationBell) { new NotificationBell({ … }); }
```

**Evidence.**
- `public/js/` is an **empty directory**; `public/fonts/` is empty too. There is no `notification-manager.js` in the repository.
- Measured: `GET /js/notification-manager.js` → **404**, on **every** page (6 requests per page, one always 404).
- Because `NotificationBell` is an undeclared identifier, `if (role && NotificationBell)` throws `ReferenceError` — so the realtime feature never initialises. `grep` finds **zero** consumers of `socket.io`/`io(` in `views/`, confirming the 155 KB client is downloaded and never used.
- Two more blocking inline `<script>` blocks plus an inline `<style>` block are emitted by the footer on every page (`public/styles.css` is 46 KB; this inline CSS is duplicated per response and is not cacheable).

**Impact.** 155 KB + 1 extra request per navigation purely for dead weight; a 404 request per page is pure latency; the ReferenceError aborts the rest of that script block. Compounding: Socket.IO's server is fully initialised (`socket/index.js`) and broadcasts are emitted on every transition (`utils/notifications.js`) to rooms **no client ever joins**.
**Affected pages:** all pages that include the header/footer (28 views).

### RC-10 — One extra database round trip on every dynamic request (`attachUser`)
**Severity: Medium. Confidence: Certain (measured, and verified *not* duplicated).**

`middleware/auth.js:10`: `User.findById(req.session.userId).select("-passwordHash").lean()` on every request that carries a session cookie. `server.js:64` mounts it globally.

**Evidence.** Query log shows exactly one `users.findOne filter={_id}` per authenticated page. `requireAuth` (`middleware/auth.js`) reuses `req.user` and does **not** re-query when ids match — so this is **1 query, not 2**: a claim worth stating explicitly because it is a common wrong diagnosis.
Static assets are **not** affected: `express.static` is mounted at `server.js:50`, *before* session/flash/attachUser, and measured `/styles.css`, `/images/logo.jpeg`, `/socket.io/socket.io.js` all execute **0 queries**. The middleware order is correct here.

**Impact.** One indexed `_id` lookup (~0.2–0.5 ms locally). Irrelevant locally; on a cloud DB it is one round trip added to the critical path of every authenticated request, including the `/api/notifications/unread-count` poll (measured 2 queries / 9.8 ms for a 13-byte response).

### RC-11 — Sessions are stored in the default in-memory store
**Severity: High (operations) / Low (latency). Confidence: Certain (code).**

`server.js:55-62` configures `express-session` with **no `store`**, so `MemoryStore` is used. `connect-mongo`/`connect-redis` are not dependencies.

**Impact (not latency):** every process restart or Render redeploy **invalidates all sessions**, forcing every user to log in again — this is exactly what a cold start feels like to a user ("it's slow and it logged me out"). Memory also grows with active sessions and cannot work across more than one instance. It is *not* a per-request slowdown (an in-process store is faster than a networked one), and I am explicitly **not** blaming it for latency.

### RC-12 — Startup hard-fails when MongoDB is unavailable
**Severity: Medium (reliability → perceived cold start). Confidence: Certain (code + log artefact).**

`server.js` awaits `connectDb()` before `app.listen`, and `process.exit(1)` on failure; `process.on("uncaughtException")` also exits. `config/db.js` sets `serverSelectionTimeoutMS: 8000` and disables `bufferCommands`.
The committed `server.log` contains exactly this failure (`"Server not started because MongoDB could not connect."`), i.e. a start was attempted with no reachable database.

**Impact.** If Atlas is slow to accept a connection during a cold start, the whole 8 s timeout is added to startup before a single request is served; any uncaught exception restarts the process. This *contributes* to cold-start pain but cannot be quantified without production access.

### RC-13 — Minor duplicate/scan paths
**Severity: Low. Confidence: Certain.**

- `/projects` (`routes/workflow.js`, client view) runs `Client.findOne({ email })` first — but `models/Client.js` has **no `email` path**, so this always returns null, then a second query runs. Two sequential queries where one would do.
- `/api/search` uses unanchored `$regex` with `$options:"i"` on `projectName`/`client.name` — cannot use an index; scans. Admin-only, low frequency.
- `/api/editor/projects/counts` (`routes/workflow.js`) loads all of an editor's projects to count them.
- `getDashboardCounts()` returns `new`/`revision` keys that nothing populates meaningfully (`STATUS.md` already flags these as deprecated), so part of the computation is dead.

---

## C. Performance measurements

**Environment:** Linux, Node v22.23.1, Express 5.2.1, Mongoose 8.14.2, MongoDB 8.2.6 (in-memory, identical schema/indexes), loopback HTTP, **no network latency**, no proxy, no compression (as shipped). Server figures: median of 5 warm requests (plus 1 discarded warm-up). Browser figures: cold = fresh browser context per page, warm = second navigation in the same context. **NODE_ENV unset** (as `npm start` runs it — `package.json` scripts carry no `NODE_ENV`).

### C.1 Server-side, 1,200 projects / 12 editors

| Route | Status | Median | Queries | Summed query time | EJS | HTML bytes | gzip size |
|---|---|---|---|---|---|---|---|
| `/` (anon) | 200 | 6.8 ms | 0 | 0 | 1.7 ms | 5,888 | 2,095 |
| `/login` (anon) | 200 | 6.2 ms | 0 | 0 | 2.0 ms | 5,658 | 1,895 |
| `/signup` (anon) | 200 | 5.5 ms | 0 | 0 | 1.3 ms | 5,842 | 1,959 |
| **`/admin`** | 200 | **300.8 ms** | **73** | **977.3 ms** | 5.2 ms | 33,225 | 4,409 |
| **`/admin/workspace`** | 200 | **421.2 ms** | 6 | 245.3 ms | **137.0 ms** | **3,878,451** | **90,535** |
| **`/admin/projects`** | 200 | **495.2 ms** | 6 | 449.3 ms | 45.2 ms | **1,049,774** | 27,711 |
| `/admin/projects/:id` | 200 | 24.3 ms | 6 | 20.2 ms | 7.3 ms | 27,955 | 5,758 |
| `/admin/projects/new` | 200 | 20.3 ms | 4 | 9.8 ms | 3.7 ms | 32,506 | 7,202 |
| **`/admin/analytics`** | 200 | **198.1 ms** | 3 | 176.4 ms | 2.2 ms | 8,955 | 2,630 |
| `/admin/profits` | 200 | 113.9 ms | 6 | 92.0 ms | 9.5 ms | 218,617 | 12,037 |
| `/admin/editor-payments` | 200 | 89.7 ms | 4 | 60.6 ms | 31.8 ms | 135,190 | 7,627 |
| `/admin/editors` | 200 | 15.8 ms | 3 | 11.1 ms | 2.2 ms | 22,046 | 3,255 |
| `/admin/payment-status` | 200 | 99.5 ms | 4 | 80.2 ms | 5.0 ms | 79,496 | 5,340 |
| `/admin/users` | 200 | 11.1 ms | 2 | 3.4 ms | 1.2 ms | 12,678 | 2,786 |
| `/admin/clients` | 200 | 16.9 ms | 3 | 8.6 ms | 0.8 ms | 27,749 | 3,516 |
| `/editor/projects` (80 owned) | 200 | 31.2 ms | 3 | 17.5 ms | 4.0 ms | 98,380 | 5,819 |
| `/editor/projects/:id` | 200 | 19.3 ms | 5 | 19.5 ms | 2.8 ms | 26,461 | 4,980 |
| `/editor/earnings` | 200 | 19.6 ms | 3 | 12.9 ms | 0.6 ms | 18,748 | 2,932 |
| `/editor/assets` | 200 | 27.8 ms | 3 | 25.5 ms | 0.3 ms | 7,392 | 2,506 |
| `/editor/profile` | 200 | 9.2 ms | 2 | 3.2 ms | 0.2 ms | 8,515 | 2,839 |
| `/api/notifications` | 200 | 16.8 ms | 3 | 17.6 ms | – | 26,529 | 1,258 |
| `/api/notifications/unread-count` | 200 | 9.8 ms | 2 | 5.1 ms | – | **13 B** | 33 |
| **`/api/projects/counts`** | 200 | **183.7 ms** | 2 | 178.5 ms | – | **115 B** | 107 |
| `/styles.css` | 200 | 4.0 ms | **0** | – | – | 46,103 | 8,544 |
| `/images/logo.jpeg` | 200 | 10.2 ms | **0** | – | – | **1,139,873** | – (already JPEG) |
| `/js/notification-manager.js` | **404** | 4.4 ms | 0 | – | – | 165 | 148 |
| `/socket.io/socket.io.js` | 200 | 16.6 ms | 0 | – | – | 155,836 | 37,660 (served gzipped) |

### C.2 Scaling: 120 → 1,200 projects (10× data)

| Route | 120 projects | 1,200 projects | Growth |
|---|---|---|---|
| `/admin` | 142.2 ms / 73 queries | 300.8 ms / 73 queries | 2.1× |
| `/admin/workspace` | 72.7 ms / 408,588 B | 421.2 ms / 3,878,451 B | **5.8× (bytes 9.5×)** |
| `/admin/projects` | 72.0 ms / 113,401 B | 495.2 ms / 1,049,774 B | **6.9× (bytes 9.3×)** |
| `/admin/analytics` | 37.1 ms | 198.1 ms | **5.3×** (page stays 9 KB) |
| `/api/projects/counts` | 28.2 ms / 110 B | 183.7 ms / 115 B | **6.5×** (payload unchanged) |
| `/admin/profits` | 38.1 ms | 113.9 ms | 3.0× |
| `/admin/payment-status` | 28.4 ms | 99.5 ms | 3.5× |
| `/editor/projects` (10 → 80 owned) | 17.6 ms | 31.2 ms | 1.8× |

The dashboard's 2.1× is because its N+1 half depends on **editor count**, not project count, while its full-collection load grows with projects — both components are visible in the same page.

### C.3 Browser measurements (Playwright/Chromium, cold vs warm, local)

| Page | Cache | Wall | TTFB | FCP | LCP | Load | Requests | Transferred | DOM nodes | Failing request |
|---|---|---|---|---|---|---|---|---|---|---|
| `/` (home) | cold | 572 ms | 20 ms | 312 ms | 312 ms | 250 ms | 6 | **1,231,324** (HTML 5,888) | 54 | 404 notification-manager.js |
| `/` | warm | 261 ms | 7 ms | 92 ms | 92 ms | 49 ms | 6 | 1,800 | – | – |
| `/login` | cold | 467 ms | 9 ms | 244 ms | 244 ms | 152 ms | 6 | **1,231,094** (HTML 5,658) | 49 | 404 |
| `/login` | warm | 248 ms | 7 ms | 124 ms | 124 ms | 39 ms | 6 | 1,800 | – | – |
| **`/admin`** | cold | 970 ms | **435 ms** | 724 ms | 724 ms | 657 ms | 6 | 1,256,333 (HTML 30,897) | 493 | 404 |
| `/admin` | warm | 626 ms | **356 ms** | 468 ms | 468 ms | 411 ms | 6 | 32,590 | – | – |
| **`/admin/workspace`** | cold | 2,256 ms | **458 ms** | **816 ms** | 816 ms | **1,933 ms** | 6 | **5,101,867** (HTML 3,876,431) | **42,859** | 404 |
| `/admin/workspace` | warm | 1,929 ms | **413 ms** | 640 ms | 640 ms | 1,715 ms | 6 | 1,800 | – | – |
| **`/admin/projects`** | cold | 1,864 ms | **467 ms** | 800 ms | 800 ms | 1,546 ms | 6 | 2,275,830 (HTML 1,050,394) | **20,516** | 404 |
| `/admin/projects` | warm | 1,764 ms | **477 ms** | 692 ms | 692 ms | 1,554 ms | 6 | 1,800 | – | – |
| `/admin/analytics` | cold | 643 ms | 170 ms | 392 ms | 392 ms | 331 ms | 6 | 1,234,388 (HTML 8,952) | 115 | 404 |
| `/admin/analytics` | warm | 405 ms | 165 ms | 248 ms | 248 ms | 196 ms | 6 | 1,800 | – | – |
| `/admin/projects/:id` | cold | 589 ms | 37 ms | 336 ms | 336 ms | 279 ms | 6 | 1,249,807 (HTML 24,371) | 308 | 404 |
| `/admin/projects/:id` | warm | 278 ms | 32 ms | 132 ms | 132 ms | 70 ms | 6 | 1,800 | – | – |
| `/editor/projects` | cold | 516 ms | 37 ms | 264 ms | 264 ms | 204 ms | 6 | 1,323,963 (HTML 98,527) | 1,830 | 404 |
| `/editor/projects` | warm | 303 ms | 37 ms | 152 ms | 152 ms | 94 ms | 6 | 100,220 | – | – |
| `/editor/projects/:id` | cold | 621 ms | 31 ms | 372 ms | 372 ms | 308 ms | 6 | 1,249,124 (HTML 23,688) | 272 | 404 |
| `/editor/projects/:id` | warm | 273 ms | 26 ms | 120 ms | 120 ms | 63 ms | 6 | 1,800 | – | – |

Observations that only real browser measurement would reveal:

- **LCP equals FCP on every page** — the largest element is the header brand (the 1.09 MB logo / its alt text), so nothing useful is painted later; the paint is gated by the header, not by content.
- **Warm navigations keep the full server latency** (TTFB 356–477 ms on admin pages) while transferring only 1,800 bytes: the 304-caching of assets works, and it proves the residual delay is **server compute**, not asset download.
- **Home and login pages are 99.5 % non-HTML bytes** — 1,231,094 transferred for ~5.7 KB of HTML.
- DOM node counts (42,859 on workspace) are a direct measure of RC-5.

### C.4 Non-measured components in the request lifecycle

| Stage | Measured? | Value |
|---|---|---|
| TCP connect, TLS, DNS | loopback only | not representative |
| helmet + urlencoded/json + session + flash | not isolated | sub-millisecond at this scale; no DB usage measured on static |
| `attachUser` | query count yes, time no | exactly **1** indexed `_id` lookup per authenticated request (≈0.2–0.5 ms local, ≈1 network RTT in production) |
| Route handler DB time | yes | summed query time per table above |
| EJS | yes | 0.2–137 ms depending on payload |
| Transfer | local only | on-loopback; gzip counterfactual provided instead |
| Cloudflare / Render | **no** | no configuration exists in the repo |

---

## D. Top five bottlenecks (ranked by user-perceived impact)

1. **Whole-collection `Project.find().lean()` used for counts/financials, on every admin page and every write** (RC-1). 176.5 ms per execution at 1,200 projects; executed 1–2× per request; grows without bound. Directly explains `/admin/analytics` taking 198 ms to return 9 KB and `/api/projects/counts` taking 184 ms to return 115 B.
2. **Unbounded HTML with no compression and no pagination** (RC-4 + RC-5). `/admin/workspace` = 3.88 MB raw / 90.5 KB gzipped, 42,859 DOM nodes, 1.9 s to `load` **on loopback**; `/admin/projects` = 1.05 MB / 20,516 nodes. The dominant cost for any real network.
3. **Admin dashboard N+1: 48 of 73 queries from a 12-editor fan-out** (RC-2). 301 ms locally where each query is ~0.3 ms; in production it is 4 serial round trips per editor plus 48 statements on the pool.
4. **1.09 MB logo + 155 KB unused Socket.IO client + one guaranteed 404 script on every page, with `max-age=0`** (RC-8 + RC-9). Makes a 5.7 KB login page transfer 1.23 MB and adds revalidation round trips to every navigation.
5. **Missing/mismatched indexes producing COLLSCAN + in-memory SORT** (RC-6). The dashboard's own top-10 list scans 1,200 documents and sorts them in memory to return 10 rows; `Notification.find({project})` scans the collection because `project` is unindexed.

---

## E. Request lifecycle breakdown (where the time goes)

`GET /admin` at 1,200 projects — measured 300.8 ms server / 435 ms browser TTFB:

```
browser ── request ──► helmet (CSP off) ─ static miss ─ body parsers ─ session (MemoryStore, in-process)
   └─ attachUser ................................ 1 query   users.findOne {_id}   (+~0.3 ms local / 1 RTT remote)
   └─ res.locals middleware ..................... 0 queries
   └─ adminRouter.use(requireDb, requireAuth, requireAdmin) ... 0 extra queries (req.user reused ✅)
   └─ GET /admin handler
        ├─ Promise.all: 16 statements (8 countDocuments, 1 limited find+2 populates, 2 user finds,
        │              3 user countDocuments, 1 notification find, 1 aggregate, 1 dueDate find+populate)
        │              3 of these are COLLSCAN / in-memory SORT (RC-6)
        ├─ SEQUENTIAL: Project.find().lean() ....... 176.5 ms      ← whole collection, all fields (RC-1)
        ├─ SEQUENTIAL: countDocuments(overdue) ..... COLLSCAN
        ├─ getDashboardCounts(allProjectsFlat) ..... duplicates the 8 counts already done (RC-3)
        ├─ computeFinancialSummary(allProjectsFlat)  JS loop over all projects
        ├─ editorWorkload: 12 × 4 awaited queries .. 48 statements, 4 deep per editor (RC-2)
        └─ res.render("admin/dashboard") ........... EJS 5.2 ms (1.7 % of server time)
   └─ transfer ................................. 33,225 B uncompressed (4,409 B gzipped)
   └─ browser: 6 requests, 1 × 404, 1.09 MB logo revalidated → FCP 724 ms, LCP 724 ms
```

`GET /admin/workspace` — measured 421.2 ms server / 458 ms TTFB / 1,933 ms load:

```
   └─ attachUser ....................................... 1 query
   └─ Project.find().populate().populate().sort().lean() ... 6 statements, 245.3 ms (SORT→COLLSCAN)
   └─ Project.aggregate($match,$group) ................. 1 statement
   └─ res.render("admin/workspace") .................... EJS 137.0 ms (33 %)
   └─ transfer ......................................... 3,878,451 B uncompressed
   └─ browser: 42,859 DOM nodes, layout+paint → load 1,933 ms
```

Measured attribution for `/admin/workspace`: **DB 245 ms (58 %) · EJS 137 ms (33 %) · other 39 ms (9 %)** of the 421 ms server time. For `/admin/projects`: **DB 449 ms (91 %) · EJS 45 ms (9 %)** of 495 ms. For `/admin`: DB waiting dominates (977 ms of summed query time parallelised into 301 ms wall) and EJS is 1.7 %.

**Cold vs persistent slowness.** Every number above is *persistent*. Nothing in the measured path is a one-time warm-up: repeating a request five times does not reduce the query count or the payload, and warm browser navigations still pay 356–477 ms of TTFB. Cold-start/sleep-wake effects exist in principle (RC-11, RC-12) but **could not be measured**, and they would *add to*, not explain, this profile.

---

## F. Infrastructure versus application

Percentages are given **only** where measurements support them.

| Layer | Verdict | Evidence |
|---|---|---|
| **Application data access** | **Dominant — the primary cause** | 176.5 ms per full-collection load; 73 queries on one page; 977 ms summed query time; `COLLSCAN`/`SORT` plans; 6.9× latency for 10× data |
| **Delivery (payload)** | **Second, independent cause** | 3.88 MB → 90.5 KB gzipped; `Content-Encoding: none`; 1,139,873 B logo; `max-age=0` |
| **EJS rendering** | Secondary, only on huge pages | 137 ms of 421 ms on workspace; 45 ms of 495 ms on projects; ≤7 ms elsewhere; **no measurable difference between dev and `NODE_ENV=production`** (workspace 137 ms vs 152 ms, dashboard 5.2 ms vs 4.2 ms) — so view caching is **not** a problem worth chasing and I am not recommending it as a fix |
| **Express middleware** | Negligible | static requests execute **0 queries**; body parsers run on irrelevant requests but cost microseconds; `attachUser` = 1 query |
| **Auth / sessions** | Small latency, real operational risk | 1 `_id` lookup per request (not duplicated); MemoryStore is *fast* but loses all sessions on restart (RC-11) |
| **Socket.IO** | Cost without benefit | 155,836 B downloaded per page; **no client code exists** to connect; broadcasts go to empty rooms |
| **MongoDB itself** | Not the villain, the misuse is | Plans show index misuse/misses, not a slow server; `status`/`assignedEditor` paths are served by indexes correctly |
| **Render** | **Not measured** | No deployment configuration in the repository; the brief's warning is respected — I am not attributing the problem to the free instance, and a bigger instance would not fix a 3.88 MB response or 73 queries |
| **Cloudflare** | **Not measured / not evidenced** | No configuration or URL in the repository |

**Attribution (application vs delivery vs infrastructure):** on user-facing page weight the split is measurable (93 % of a light page is the logo; 43× compression headroom on the big pages). On server latency the application owns essentially all of it (91 % DB on `/admin/projects`, 58 % DB + 33 % EJS on `/admin/workspace`, 98 % DB on `/admin`). Infrastructure cannot be quantified from this repository and is **not required** to explain the observed behaviour.

---

## G. Remediation strategy

Nothing was changed. These are proposals only, ordered by expected benefit per unit of risk. Each cites the measurement that justifies it.

### P0 — Critical (the app is slow because of these)

**P0-1 · Replace whole-collection loads with MongoDB aggregation for counts and money.**
*What:* one `$group`/`$facet` aggregation over `status`/`payment.*` replaces `Project.find().lean()` wherever only counts or totals are needed (`routes/admin.js:102-111`, `routes/workflow.js:322`, `routes/owner.js:32`, `routes/workflow.js:1555`, and the four write paths `workflow.js:279`, `admin.js:355`, `workflow.js:493`, `workflow.js:967`).
*Why:* 176.5 ms → a single index-supported aggregation returning a handful of numbers; removes the largest per-request cost and the write-path hitch.
*Expected benefit:* `/admin/analytics` 198 ms → tens of ms; `/api/projects/counts` 184 ms → ~10 ms; every mutation stops paying 176 ms.
*Regression risk:* low–medium — counts must stay byte-identical (`getDashboardCounts` semantics, `revision`/`new` legacy keys).
*Files:* `routes/admin.js`, `routes/workflow.js`, `routes/owner.js`, `utils/workflow.js`.
*Validation:* parity test comparing `getDashboardCounts()` output with the new aggregation on the seeded fixture; `explain()` must show no `COLLSCAN`; `/api/projects/counts` payload byte-compared before/after.

**P0-2 · Eliminate the dashboard N+1 with two grouped queries.**
*What:* replace `editorWorkload` (`routes/admin.js:124-158`, 48 statements) with one `$match {assignedEditor:{$ne:null}}` + `$group` by `assignedEditor` and status, plus one `$group` for pending payments, plus one `$group` + `$min` for next deadline — then join in JS (the pattern already exists in `routes/admin.js:254` and `:386` for workspace/editors).
*Why:* 48 queries → 3; removes the 4-deep serial chain per editor.
*Expected benefit:* `/admin` 301 ms → well under 100 ms locally; in production removes ~48 round trips and the pool contention.
*Regression risk:* low — same numbers, and the aggregation idiom is already used in the same file (no new pattern).
*Files:* `routes/admin.js`.
*Validation:* Playwright assertion that each editor row shows identical active/working/pending/deadline values pre/post; query-count instrumentation asserts ≤ 10 statements for `/admin`.

**P0-3 · Enable gzip/brotli compression for text responses.**
*What:* mount `compression` before the routes (one middleware; not currently a dependency).
*Why:* measured 3,878,451 → 90,535 B for the workspace page; 1,049,774 → 27,711 B for projects.
*Expected benefit:* ~40× less HTML on the two heaviest pages; the single largest win for real-world FCP on admin pages.
*Regression risk:* very low (skip already-compressed types; SSE/streaming not used here).
*Files:* `server.js` (+ `package.json` dependency).
*Validation:* `curl -H "Accept-Encoding: gzip" -sI` shows `Content-Encoding: gzip`; Playwright transfer bytes for `/admin/workspace` drop to double digits of KB.

**P0-4 · Paginate or cap every project list (server-side).**
*What:* `/admin/workspace`, `/admin/projects`, `/editor/projects`, `/admin/profits`, `/admin/editor-payments`, `/admin/payment-status` currently return every row. Add `limit`+`skip` (or a status-scoped fetch plus "load more") and move search/filter into the query.
*Why:* directly reduces bytes, DOM nodes and EJS time measured in C.3/C.1. Until this lands, compression alone still ships one large HTML document.
*Expected benefit:* `/admin/workspace` bytes and EJS time scale with page size, not project count; DOM nodes from 42,859 to a few thousand.
*Regression risk:* medium — changes UX (tabs/filters/search semantics). `STATUS.md` already notes workspace filtering is client-side-only, so this is also a correctness improvement.
*Files:* the five handlers above + their EJS views (`workspace.ejs`, `projects/index.ejs`, …).
*Validation:* render at 1,200 projects and assert DOM node count and byte size budgets; manual parity of visible rows.

**P0-5 · Fix the brand asset and the dead scripts.**
*What:* resize/convert `public/images/logo.jpeg` (1,139,873 B) to a small logo (a 96–256 px WebP/AVIF plus a proper `favicon.ico`), point `header.ejs`/`layout-start.ejs` at it; either restore `public/js/notification-manager.js` or remove both script tags and the `NotificationBell` block; stop loading `/socket.io/socket.io.js` on pages that have no socket consumer.
*Why:* 93 % of a light page is that one image; the 404 and the ReferenceError are unconditional on 28 views.
*Expected benefit:* `/login` 1,231,094 → a few tens of KB; one fewer request per page; removes a JS error from every page.
*Regression risk:* low (visual identity must be confirmed); medium if realtime is expected to work — in that case restoring the client is the fix, not deleting the tags.
*Files:* `public/images/`, `views/partials/header.ejs`, `views/partials/footer.ejs`, `views/admin/partials/layout-start.ejs`.
*Validation:* Playwright: zero 4xx on any page; `/login` transfer < 100 KB; no console errors.

### P1 — High impact

**P1-1 · Make the top-10 sort use an index (or change the sort to match the existing index).** `{priority:-1,createdAt:-1}` cannot use `{priority:1,createdAt:-1}`; `explain` proves `SORT → COLLSCAN` on 1,200 docs for 10 rows. Either sort `{priority:1,createdAt:-1}`-compatibly or add the matching compound index deliberately (weigh against the six existing indexes). *Validation:* `explain` shows `IXSCAN` + no `SORT` stage; docsExamined ≈ 10.
**P1-2 · Index the missing access paths:** `Notification.project` (project-detail scans the whole notification collection), `Project.createdAt` (the "projects today" count scans everything), `Project.dueDate` (both deadline widgets sort in memory), and a `User` index for `{role, availability, isActive}`. *Validation:* each `explain` loses `COLLSCAN`; `keysExamined > 0`.
**P1-3 · Bound the recent-activity aggregation:** add `$match` on a recent time window (or a `$sort`+`$limit` on projects first, then `$unwind`) so it no longer unwinds 7,200 documents to return 8. *Validation:* `nReturned=8` with `docsExamined` bounded by the window.
**P1-4 · Stop shipping irrelevant fields in list queries:** add `.select(...)` / exclude `submissions`, `feedback`, `activityTimeline` on list pages (they are only needed on detail pages). Reduces both the Mongo transfer and the HTML. *Validation:* measure `Project.find().select()` payload size and page bytes.
**P1-5 · Render only the active tab in `workspace.ejs`** instead of all three panels plus an editor `<select>` per card. *Validation:* DOM node count budget on `/admin/workspace`.
**P1-6 · Give static assets a real cache policy** (`maxAge` + `immutable` for fingerprinted assets; `must-revalidate` only for HTML). Measured `max-age=0` forces revalidation of 1.2 MB of assets per navigation. *Validation:* second-load request count/transfer.

### P2 — Medium impact

**P2-1 · Move sessions to a persistent store** (`connect-mongo` against the existing database) so redeploys don't log everyone out. Explicitly *not* a latency fix — it fixes the "it made me log in again" half of cold-start pain. *Validation:* restart the process; session survives.
**P2-2 · Precompute `/api/projects/counts`** (or serve it from the same aggregation as P0-1) and drop `/api/editor/projects/counts`'s full set load. Measured 184 ms for 115 bytes.
**P2-3 · Merge the duplicate count mechanisms** (`countDocuments` × 8 vs `getDashboardCounts`) into one source of truth, removing the legacy `new`/`revision` keys.
**P2-4 · Fix `/projects`' `Client.findOne({email})`** — the schema has no `email` path, so that query can only return null and forces a second query.
**P2-5 · Avoid the per-editor `updateEditorAvailability` read-modify-write** in the assignment path (a `countDocuments` + `findById` + `save` per affected editor, on top of the full-collection count load).
**P2-6 · Tighten startup:** consider `app.listen` before/independent of Mongo readiness with a health check, so a slow Atlas handshake doesn't add 8 s to a cold start (careful: `requireDb` already guards routes).

### P3 — Optional / hygiene

- `contentSecurityPolicy: false` in helmet is a security posture decision, not a performance one — leave it out of any performance change.
- Remove the footer's duplicated inline `<style>` and inline scripts into `public/styles.css` / a real JS file so they are cacheable.
- Add `ETag`-friendly `Last-Modified`/`immutable` headers as in P1-6.
- Consider `dns-prefetch`/`preconnect` only after the asset fix — currently pointless.
- Delete the committed `cookies.txt` and `server.log` from the repository (hygiene; `.env` must never be committed).

### What should **not** be touched

- **Permission gates** (`requireAuth`, `requireEditor`, `requireAdmin`, `ownerRouter.use`, ownership checks in editor routes). Nothing in this report requires weakening them; several “fixes” that skip `attachUser` would.
- **Transition/status logic and the `Project`/`Notification` enums** (`utils/workflow.js`, `models/Project.js`, `models/Notification.js`). They are not a performance problem, and `AGENTS.md` documents that changing them silently is how this app breaks.
- **Payment/payout logic** (`markPayoutPaid`, `computeFinancialSummary`, financial pages) beyond *how* the data is fetched — the arithmetic must stay identical.
- **Express session cookie semantics** (httpOnly, `saveUninitialized:false`, `resave:false`) — change the store, not the cookie contract.
- **The middleware order in `server.js`** — static *already* bypasses session/`attachUser` (measured 0 queries on static). Reordering it would be churn.
- **Render/Cloudflare plan upgrades.** Not supported by any measurement here, and they would not compress a 3.88 MB response or remove 48 queries.

---

## H. Performance targets

Targets assume the P0 set lands and are expressed for a **mid-size dataset (≈5,000 projects, ≈20 editors)** with a cloud MongoDB and a normal internet connection. Locally measured baselines are shown for reference.

| Metric | Current (local, 1,200 projects) | Target (warm, 5,000 projects, real network) | How verified |
|---|---|---|---|
| TTFB — admin dashboard | 301 ms server / 435 ms browser | **< 250 ms**, and **< 100 ms** server-side | Playwright TTFB + handler timing |
| TTFB — warm navigation anywhere | 356–477 ms | **< 200 ms** | Playwright warm TTFB |
| Server response — any admin page | up to 495 ms | **< 200 ms** | route timing harness |
| Queries per page | 73 on `/admin` | **≤ 10** on every page | instrumented query counter |
| DB execution per page | 977 ms summed | **< 50 ms** summed | instrumentation |
| Collection scans on hot paths | 4+ (`SORT→COLLSCAN`, `createdAt`, `Notification.project`, `User`) | **zero** | `explain("executionStats")` |
| HTML per page (raw) | 3,878,451 B | **< 250 KB** | byte measurement |
| HTML per page (gzip) | 90,535 B (currently uncompressed) | **< 60 KB compressed** | `Content-Encoding` response |
| FCP — workspace/projects | 816 / 800 ms (loopback!) | **< 1.5 s on cable, < 2.5 s on 4G** | Playwright with network throttling |
| LCP | equals FCP (header-gated) | **< 2.5 s** | Playwright |
| DOM nodes per list page | 42,859 | **< 5,000** | Playwright `getElementsByTagName("*")` |
| Page weight — login/home | 1,231,094 B | **< 100 KB** | Playwright transfer bytes |
| Requests per page | 6 (one is a 404) | **5, zero 4xx** | Playwright network log |
| INP | not measured | **< 200 ms** (measure after P0-4/P1-5) | interaction timing |
| Cold start (if Render) | not measurable here | **documented and separately measured** once a deployment target exists | Render logs/metrics |

---

## I. Direct answers to the six questions

1. **Why is it slow?** Because the application recomputes global state from the entire `projects` collection on every admin page — and on the dashboard, adds a 12×4 per-editor query fan-out — then renders all of it into uncompressed, unpaginated HTML and ships a 1.09 MB logo with it. The cost is proportional to total data, not to what the user asked to see.
2. **Which exact components?** `routes/admin.js` (`GET /` handler, lines 24–215, especially 102 and 124–158), `routes/workflow.js` (`/admin/projects` lines 295–360 including the duplicate count at 322; `/api/projects/counts` at 1555), `routes/owner.js:30-70` (`/admin/analytics`), `utils/workflow.js` (`getDashboardCounts`, `computeFinancialSummary` use), `models/Project.js:126-131` (index mismatch), `models/Notification.js` (no `project` index), `views/admin/workspace.ejs` (unbounded card rendering), `views/partials/header.ejs:7-9` (blocking scripts, missing file), `views/partials/footer.ejs` (duplicate script + `NotificationBell` ReferenceError), `server.js` (no compression), `public/images/logo.jpeg` (1.09 MB).
3. **Where is most time wasted?** Server-side, waiting on MongoDB for bulk work: 176.5 ms per full-collection read and 977 ms of summed query time on `/admin`. Then, on the wire: 3.88 MB of uncompressed HTML (43× compressible) plus 1.09 MB of logo.
4. **Biggest bottleneck?** The whole-collection `Project.find().lean()` used for counts and financials (RC-1). One call, one line, on every admin page and every mutation, growing linearly.
5. **What should be fixed first?** In order: (P0-1) replace full loads with aggregation, (P0-2) collapse the dashboard N+1 into 2–3 grouped queries, (P0-3) turn on compression, (P0-4) paginate lists, (P0-5) shrink the logo and fix/remove the dead scripts.
6. **What should not be touched?** Permission gates, status-transition and enum logic, payment arithmetic, session cookie semantics, the already-correct middleware ordering, and the hosting plan — none of them is a measured cause.

---

## J. Compliance with the restrictions

| Restriction | Status |
|---|---|
| No application code modified | ✅ No project file edited (only this report added) |
| No dependencies installed | ✅ Used `mongodb-memory-server`, `mongoose`, `bcryptjs`, `playwright` already present in `node_modules` |
| No package/package-lock changes | ✅ |
| No schema/index/DB changes | ✅ In-memory DB only; schemas and indexes read, never altered |
| No production env vars changed | ✅ Env for the probe was process-local; `.env` never read |
| No production restart/deploy | ✅ |
| No secrets exposed | ✅ `.env` and `cookies.txt` never opened; no credentials printed; the connection string was logged only with `<credentials>` redaction by the app itself |
| No destructive tests | ✅ GETs + login POST against a throwaway in-memory database; no project/assignment/payment mutations |
| No speculative fixes | ✅ Every recommendation traces to a measurement or an `explain` plan above |
| Local vs production clearly separated | ✅ Section C and the limitations table |
