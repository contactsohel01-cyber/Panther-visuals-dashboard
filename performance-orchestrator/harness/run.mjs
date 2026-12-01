// Repeatable performance harness for Panther Visuals Dashboard.
//
// Boots the REAL server.js against an isolated in-memory MongoDB, seeds a
// deterministic synthetic dataset, then measures each page:
//   - median wall time (keep-alive HTTP, sequential, N runs) -> server compute
//   - MongoDB statements issued per request (instrumented at driver level)
//   - summed query execution time, EJS render time
//   - uncompressed and compressed response bytes (raw sockets, no auto-inflate)
//   - query plans via explain("executionStats")
//   - optional Playwright paint metrics / DOM node counts
//
// It never reads .env, never uses a remote URI and never writes to anything
// except performance-orchestrator/results/<label>.json.
//
// Usage:
//   node performance-orchestrator/harness/run.mjs --label stage0-baseline
//   node performance-orchestrator/harness/run.mjs --label after --projects 1200 --browser
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import path from "node:path";
import fs from "node:fs";
import http from "node:http";
import zlib from "node:zlib";

const ROOT = process.cwd();
const REQ = createRequire(path.join(ROOT, "package.json"));

function arg(name, fallback) {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  if (hit) return hit.split("=").slice(1).join("=");
  const idx = process.argv.indexOf(`--${name}`);
  if (idx !== -1 && process.argv[idx + 1] && !process.argv[idx + 1].startsWith("--")) return process.argv[idx + 1];
  return fallback;
}
const hasFlag = (name) => process.argv.includes(`--${name}`);

const LABEL = arg("label", "unlabelled");
const PROJECTS = Number(arg("projects", 1200));
const PORT = Number(arg("port", 3999));
const RUNS = Number(arg("runs", 5));
const WITH_BROWSER = hasFlag("browser");
const OUT_DIR = path.join(ROOT, "performance-orchestrator", "results");
const BASE = `http://127.0.0.1:${PORT}`;

// ---------- isolated database ----------
// Prefer the already-cached mongod binary so the harness never needs network.
const cachedBinary = path.join(ROOT, "node_modules/.cache/mongodb-memory-server/mongod-x64-ubuntu-8.2.6");
if (fs.existsSync(cachedBinary)) process.env.MONGOMS_SYSTEM_BINARY = cachedBinary;
const { MongoMemoryServer } = REQ("mongodb-memory-server");
const bootStart = performance.now();
const mongod = await MongoMemoryServer.create({ instance: { dbName: "panther_perf" } });
const uri = mongod.getUri("panther_perf");

process.env.MONGODB_URI = uri;
process.env.MONGO_URI = uri;
process.env.PORT = String(PORT);
process.env.SESSION_SECRET = "harness-only-secret";
delete process.env.NODE_ENV; // measure the same mode for every stage

// ---------- instrumentation ----------
const mongoose = REQ("mongoose");
const ejs = REQ("ejs");

let qCount = 0;
let qMs = 0;
let qByOp = {};
let qLog = [];
let renderCount = 0;
let renderMs = 0;

function resetCounters() {
  qCount = 0;
  qMs = 0;
  qByOp = {};
  qLog = [];
  renderCount = 0;
  renderMs = 0;
}

function queryShape(q) {
  const filter = (q.getFilter && q.getFilter()) || {};
  const opts = q.options || {};
  const parts = Object.keys(filter).map((k) => {
    const v = filter[k];
    if (v && typeof v === "object" && !(v instanceof Date) && !(v instanceof mongoose.Types.ObjectId)) {
      return `${k}:{${Object.keys(v).join(",")}}`;
    }
    return k;
  });
  return `filter={${parts.join(",")}} limit=${opts.limit ?? "NONE"} proj=${opts.projection ? `${Object.keys(opts.projection).length}f` : "ALL"}`;
}

const origQueryExec = mongoose.Query.prototype.exec;
mongoose.Query.prototype.exec = function instrumentedQueryExec(...args) {
  const start = performance.now();
  qCount++;
  const name = this.mongooseCollection?.name || "?";
  qByOp[`${name}.${this.op}`] = (qByOp[`${name}.${this.op}`] || 0) + 1;
  if (qLog.length < 500) qLog.push(`${name}.${this.op} ${queryShape(this)}`);
  const p = origQueryExec.apply(this, args);
  const stop = () => {
    qMs += performance.now() - start;
  };
  if (p && typeof p.then === "function") p.then(stop, stop);
  else stop();
  return p;
};

const origAggExec = mongoose.Aggregate.prototype.exec;
mongoose.Aggregate.prototype.exec = function instrumentedAggExec(...args) {
  const start = performance.now();
  qCount++;
  const key = `${this._model?.collection?.name || "aggregate"}.aggregate`;
  qByOp[key] = (qByOp[key] || 0) + 1;
  qLog.push(key);
  const p = origAggExec.apply(this, args);
  const stop = () => {
    qMs += performance.now() - start;
  };
  if (p && typeof p.then === "function") p.then(stop, stop);
  else stop();
  return p;
};

// Express resolves the view engine through ejs.__express, not renderFile.
const origRenderFile = ejs.renderFile;
function timedRenderFile(...args) {
  const cb = args[args.length - 1];
  renderCount++;
  const start = performance.now();
  if (typeof cb === "function") {
    return origRenderFile.apply(this, args.slice(0, -1).concat(function (err, str) {
      renderMs += performance.now() - start;
      cb(err, str);
    }));
  }
  const p = origRenderFile.apply(this, args);
  if (p && typeof p.then === "function") {
    const stop = () => {
      renderMs += performance.now() - start;
    };
    p.then(stop, stop);
  }
  return p;
}
ejs.renderFile = timedRenderFile;
ejs.__express = timedRenderFile;

process.on("unhandledRejection", () => {});
await import(pathToFileURL(path.join(ROOT, "server.js")).href);
const appBootMs = performance.now() - bootStart;

// ---------- seed ----------
const bcrypt = REQ("bcryptjs");
const { User } = await import(pathToFileURL(path.join(ROOT, "models/User.js")).href);
const { Project } = await import(pathToFileURL(path.join(ROOT, "models/Project.js")).href);
const { Client } = await import(pathToFileURL(path.join(ROOT, "models/Client.js")).href);
const { Notification } = await import(pathToFileURL(path.join(ROOT, "models/Notification.js")).href);
const { seedBase, addProjects, seedNotifications, DEFAULT_PASSWORD } = await import("./seed.mjs");

const hash = await bcrypt.hash(DEFAULT_PASSWORD, 10);
await User.create([
  { name: "Perf Admin", email: "admin@bench.test", passwordHash: hash, role: "admin" },
  { name: "Perf Owner", email: "owner@bench.test", passwordHash: hash, role: "owner" },
]);

const ctx = await seedBase({ User, Client, Project, Notification }, { hash });
await addProjects(ctx, 0, PROJECTS);
const notificationCount = await seedNotifications(ctx, 300);

// ---------- http ----------
const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });

function rawRequest(pathname, { cookie, acceptEncoding = "identity" } = {}) {
  return new Promise((resolve, reject) => {
    const started = performance.now();
    const req = http.request(
      {
        host: "127.0.0.1",
        port: PORT,
        path: pathname,
        method: "GET",
        agent,
        headers: { ...(cookie ? { cookie } : {}), "accept-encoding": acceptEncoding },
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks),
            ms: performance.now() - started,
          });
        });
      },
    );
    req.on("error", reject);
    req.end();
  });
}

async function login(email) {
  const res = await fetch(`${BASE}/login`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ email, password: DEFAULT_PASSWORD }),
    redirect: "manual",
  });
  const cookies = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  return { cookie: cookies.map((c) => c.split(";")[0]).join("; "), status: res.status, location: res.headers.get("location") };
}

async function measure(pathname, { cookie, runs = RUNS } = {}) {
  // warm-up (route compilation, view file read, index warm)
  await rawRequest(pathname, { cookie });

  const times = [];
  let snapshot = null;
  let output = null;
  for (let i = 0; i < runs; i++) {
    resetCounters();
    const res = await rawRequest(pathname, { cookie });
    times.push(res.ms);
    if (i === 0) {
      output = res;
      snapshot = { queries: qCount, queryMs: qMs, renders: renderCount, ejsMs: renderMs, queryLog: qLog.slice() };
    }
  }
  times.sort((a, b) => a - b);

  const compressed = await rawRequest(pathname, { cookie, acceptEncoding: "gzip, deflate, br" });
  const gzBody = compressed.body;
  const declaresCompression = Boolean(compressed.headers["content-encoding"]);

  return {
    path: pathname,
    status: output.status,
    bytes: output.body.length,
    // bytes actually put on the wire when the client advertises gzip
    wireBytes: gzBody.length,
    compression: declaresCompression ? compressed.headers["content-encoding"] : "none",
    gzipEquivalent: /text\/html|text\/css|javascript|application\/json/.test(output.headers["content-type"] || "")
      ? zlib.gzipSync(output.body, { level: 6 }).byteLength
      : null,
    medianMs: Number(times[Math.floor(times.length / 2)].toFixed(1)),
    p95Ms: Number(times[Math.min(times.length - 1, Math.floor(times.length * 0.95))].toFixed(1)),
    queries: snapshot.queries,
    queryMs: Number(snapshot.queryMs.toFixed(1)),
    ejsCalls: snapshot.renders,
    ejsMs: Number(snapshot.ejsMs.toFixed(1)),
    queryLog: snapshot.queryLog,
    headers: {
      contentType: output.headers["content-type"] || null,
      cacheControl: output.headers["cache-control"] || null,
      etag: output.headers.etag ? "present" : "absent",
      contentLength: output.headers["content-length"] || null,
    },
  };
}

// ---------- routes ----------
const admin = await login("admin@bench.test");
const owner = await login("owner@bench.test");
const editor = await login("editor0@bench.test");
if (admin.status !== 302) throw new Error(`admin login failed: ${admin.status}`);

const sampleOngoing = await Project.findOne({ status: "ongoing", assignedEditor: ctx.editors[0]._id }).select("_id").lean();
const sampleAny = await Project.findOne().select("_id").lean();
const sampleProjectId = (sampleAny?._id || "").toString();
const editorProjectId = (sampleOngoing?._id || sampleAny?._id || "").toString();

const distributions = {
  projectsByStatus: await Project.aggregate([{ $group: { _id: "$status", n: { $sum: 1 } } }, { $sort: { _id: 1 } }]),
  projectsByEditor: await Project.aggregate([
    { $group: { _id: "$assignedEditor", n: { $sum: 1 } } },
    { $sort: { n: -1 } },
  ]).then((rows) => rows.map((r) => ({ editor: String(r._id), n: r.n }))),
  timelineEntries: await Project.aggregate([{ $project: { n: { $size: "$activityTimeline" } } }, { $group: { _id: null, n: { $sum: "$n" } } }]).then((r) => r[0]?.n ?? 0),
};

const routes = [];
for (const p of ["/", "/login", "/signup"]) routes.push(await measure(p));
for (const p of [
  "/admin",
  "/admin/workspace",
  "/admin/projects",
  `/admin/projects/${sampleProjectId}`,
  "/admin/projects/new",
  "/admin/analytics",
  "/admin/profits",
  "/admin/editor-payments",
  "/admin/editors",
  "/admin/payment-status",
  "/admin/users",
  "/admin/clients",
]) routes.push(await measure(p, { cookie: admin.cookie }));
for (const p of ["/editor/projects", `/editor/projects/${editorProjectId}`, "/editor/earnings", "/editor/assets", "/editor/profile"]) {
  routes.push(await measure(p, { cookie: editor.cookie }));
}
for (const p of ["/api/notifications", "/api/notifications/unread-count", "/api/projects/counts"]) {
  routes.push(await measure(p, { cookie: admin.cookie }));
}
for (const p of ["/styles.css", "/images/logo.jpeg", "/js/notification-manager.js", "/socket.io/socket.io.js"]) {
  routes.push(await measure(p, { runs: 1 }));
}

// ---------- query plans (identical questions every stage) ----------
const DAY_START = new Date(new Date().setHours(0, 0, 0, 0));
const NOW = new Date();
const { ObjectId } = mongoose.Types;

async function plan(label, cursor) {
  const ex = await cursor.explain("executionStats");
  const stages = [];
  const walk = (node) => {
    if (!node) return;
    if (node.stage) stages.push(node.stage);
    for (const k of ["inputStage", "outerStage", "innerStage", "thenStage", "elseStage"]) if (node[k]) walk(node[k]);
    if (Array.isArray(node.inputStages)) node.inputStages.forEach(walk);
  };
  walk(ex.queryPlanner?.winningPlan || ex.stages);
  const es = ex.executionStats || {};
  return {
    label,
    stages: stages.join(" -> "),
    docsExamined: es.totalDocsExamined ?? null,
    keysExamined: es.totalKeysExamined ?? null,
    returned: es.nReturned ?? null,
    executionMs: es.executionTimeMillis ?? null,
  };
}

const explains = [];
explains.push(await plan("dashboard top-10 sort {priority:-1,createdAt:-1} limit 10", Project.find({}).sort({ priority: -1, createdAt: -1 }).limit(10)));
explains.push(await plan("admin project list sort {priority:-1,createdAt:-1} (no limit)", Project.find({}).sort({ priority: -1, createdAt: -1 })));
explains.push(await plan("created-today filter {createdAt:{$gte:startOfDay}}", Project.find({ createdAt: { $gte: DAY_START } })));
explains.push(await plan("upcoming {dueDate:{$gte:now},status:{$nin:[completed]}} sort dueDate", Project.find({ dueDate: { $gte: NOW, $ne: null }, status: { $nin: ["completed"] } }).sort({ dueDate: 1 }).limit(5)));
explains.push(await plan("overdue {dueDate:{$lt:now},status:{$nin:[completed]}}", Project.find({ dueDate: { $lt: NOW, $ne: null }, status: { $nin: ["completed"] } })));
explains.push(await plan("count completed {status:'completed'}", Project.find({ status: "completed" })));
explains.push(await plan("count completed+editor unpaid", Project.find({ status: "completed", "payment.editor.status": "pending" })));
explains.push(await plan("project detail notifications {project:id}", Notification.find({ project: new ObjectId(sampleProjectId) })));
explains.push(await plan("editors {role:'editor'}", User.find({ role: "editor" })));
explains.push(await plan("available editors {role,availability,isActive}", User.find({ role: "editor", availability: "available", isActive: true })));
explains.push(await plan("editor own projects {assignedEditor:id}", Project.find({ assignedEditor: ctx.editors[0]._id })));
explains.push(await plan("admin list by status {status} sort createdAt", Project.find({ status: "ongoing" }).sort({ createdAt: -1 })));

// full-collection load: the pattern used for counts/summaries
const loadStart = performance.now();
const allProjects = await Project.find().lean();
const fullLoadMs = Number((performance.now() - loadStart).toFixed(1));

// ---------- browser ----------
let browserRows = null;
if (WITH_BROWSER) {
  const { chromium } = REQ("playwright");
  const browser = await chromium.launch({ args: ["--no-sandbox"] });
  const cookieValue = (c) => (c ? c.split("connect.sid=")[1]?.split(";")[0] : null);
  const pages = [
    ["/", null],
    ["/login", null],
    ["/admin", admin.cookie],
    ["/admin/workspace", admin.cookie],
    ["/admin/projects", admin.cookie],
    ["/admin/analytics", admin.cookie],
    [`/admin/projects/${sampleProjectId}`, admin.cookie],
    ["/editor/projects", editor.cookie],
    [`/editor/projects/${editorProjectId}`, editor.cookie],
  ];
  browserRows = [];
  for (const [p, cookie] of pages) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    if (cookie) {
      await context.addCookies([{ name: "connect.sid", value: cookieValue(cookie), domain: "127.0.0.1", path: "/" }]);
    }
    const page = await context.newPage();
    await page.addInitScript(() => {
      window.__lcp = null;
      new PerformanceObserver((list) => {
        const e = list.getEntries();
        window.__lcp = e[e.length - 1].startTime;
      }).observe({ type: "largest-contentful-paint", buffered: true });
    });
    const failed = [];
    page.on("response", (r) => {
      if (r.status() >= 400) failed.push(`${r.status()} ${new URL(r.url()).pathname}`);
    });
    const wallStart = Date.now();
    await page.goto(`${BASE}${p}`, { waitUntil: "load", timeout: 120000 });
    await page.waitForTimeout(250);
    const metrics = await page.evaluate(() => {
      const nav = performance.getEntriesByType("navigation")[0];
      const paint = performance.getEntriesByType("paint");
      const res = performance.getEntriesByType("resource");
      return {
        ttfb: Math.round(nav.responseStart),
        fcp: Math.round(paint.find((x) => x.name === "first-contentful-paint")?.startTime || 0),
        lcp: window.__lcp ? Math.round(window.__lcp) : null,
        load: Math.round(nav.loadEventEnd),
        requests: res.length + 1,
        transferBytes: Math.round(res.reduce((a, r) => a + (r.transferSize || 0), 0) + (nav.transferSize || 0)),
        htmlDecoded: nav.decodedBodySize,
        domNodes: document.getElementsByTagName("*").length,
      };
    });
    browserRows.push({ path: p, wallMs: Date.now() - wallStart, ...metrics, failed: [...new Set(failed)] });
    await context.close();
  }
  await browser.close();
}

// ---------- integrity checks (opt-in) ----------
let integrity = null;
if (hasFlag("verify")) {
  const checks = [];
  const record = (name, pass, detail) => checks.push({ name, pass, detail });

  const jsonGet = async (pathname, cookie) => {
    const res = await rawRequest(pathname, { cookie });
    try {
      return JSON.parse(res.body.toString());
    } catch (_) {
      return null;
    }
  };

  // 1. Counts API equals an independent in-memory count of the same documents.
  const countsApi = await jsonGet("/api/projects/counts", admin.cookie);
  const allDocs = await Project.find().lean();
  const expected = { new: 0, unassigned: 0, active: 0, review: 0, revision: 0, completed: 0, payment: 0, paid: 0, total: allDocs.length };
  const groupMap = { pending_assignment: "unassigned", assigned: "active", ongoing: "active", submitted: "review", completed: "completed" };
  for (const doc of allDocs) {
    const group = groupMap[doc.status];
    if (expected[group] !== undefined) expected[group] += 1;
  }
  record("counts API matches independent count", JSON.stringify(countsApi) === JSON.stringify(expected), { api: countsApi, expected });

  // 2. Every project stays reachable: the union of all pages equals the collection.
  const idsFromPages = async (pathForPage, cookie) => {
    const seen = new Set();
    const first = await rawRequest(pathForPage(1), { cookie });
    const pageMatch = first.body.toString().match(/Page 1 of (\d+)/);
    const pages = pageMatch ? Number(pageMatch[1]) : 1;
    const collect = (html) => {
      for (const m of html.matchAll(/href="\/admin\/projects\/([a-f0-9]{24})"/g)) seen.add(m[1]);
    };
    collect(first.body.toString());
    for (let page = 2; page <= pages; page++) {
      const res = await rawRequest(pathForPage(page), { cookie });
      collect(res.body.toString());
    }
    return { ids: seen, pages };
  };

  const projectList = await idsFromPages((page) => `/admin/projects?page=${page}`, admin.cookie);
  const allIds = new Set((await Project.find().select("_id").lean()).map((d) => String(d._id)));
  record(
    "admin project list: pagination exposes every project exactly once",
    projectList.ids.size === allIds.size && [...allIds].every((id) => projectList.ids.has(id)),
    { pages: projectList.pages, rendered: projectList.ids.size, collection: allIds.size },
  );

  // 3. Workspace: each tab's pages cover exactly that tab's statuses.
  const tabStatuses = { my: ["pending_assignment", "assigned"], ongoing: ["ongoing", "submitted"], completed: ["completed"] };
  for (const [tab, statuses] of Object.entries(tabStatuses)) {
    const expectedIds = new Set(
      (await Project.find({ status: { $in: statuses } }).select("_id").lean()).map((d) => String(d._id)),
    );
    const pages = [];
    for (let page = 1; page <= 40; page++) {
      const res = await rawRequest(`/admin/workspace?tab=${tab}&page=${page}`, { cookie: admin.cookie });
      const html = res.body.toString();
      const pageIds = new Set([...html.matchAll(/href="\/admin\/projects\/([a-f0-9]{24})"/g)].map((m) => m[1]));
      const carriesOverlap = [...pageIds].some((id) => pages.some((prev) => prev.has(id)));
      if (!pageIds.size) break;
      if (carriesOverlap) break;
      pages.push(pageIds);
      if (!/href="[^"]*page=\d+"[^>]*rel="next"/.test(html) && !html.includes("rel=\"next\"")) break;
    }
    const union = new Set();
    for (const set of pages) for (const id of set) union.add(id);
    record(
      `workspace tab "${tab}": pages cover every project in the tab`,
      union.size === expectedIds.size && [...expectedIds].every((id) => union.has(id)),
      { pages: pages.length, rendered: union.size, expected: expectedIds.size },
    );
  }

  // 4. Workspace priority filter narrows to that priority only (first page).
  const urgentRows = await Project.countDocuments({ priority: "urgent", status: { $in: ["pending_assignment", "assigned"] } });
  const urgentHtml = (await rawRequest("/admin/workspace?tab=my&priority=urgent", { cookie: admin.cookie })).body.toString();
  const urgentCards = (urgentHtml.match(/class="card project-card"/g) || []).length;
  const nonUrgentCards = (urgentHtml.match(/class="card project-card" data-status="[^"]*" data-priority="(?!urgent")/g) || []).length;
  record(
    "workspace priority filter returns only matching projects",
    nonUrgentCards === 0 && urgentCards === Math.min(urgentRows, 25) && urgentCards > 0,
    { rendered: urgentCards, expectedFirstPage: Math.min(urgentRows, 25), nonUrgent: nonUrgentCards },
  );

  // 5. Profits ledger: summary totals equal the financial function over all completed docs.
  const profitsHtml = (await rawRequest("/admin/profits?page=1", { cookie: admin.cookie })).body.toString();
  const completedDocs = await Project.find({ status: "completed" }).lean();
  const expectedSummary = (await import(pathToFileURL(path.join(ROOT, "utils/workflow.js")).href)).computeFinancialSummary(completedDocs);
  const money = (value) => `₹${Number(value || 0).toFixed(2)}`;
  record(
    "profits page renders the same client revenue as computeFinancialSummary",
    profitsHtml.includes(money(expectedSummary.totalClientAmount)) && profitsHtml.includes(money(expectedSummary.totalProfit)),
    { expectedClient: expectedSummary.totalClientAmount, expectedProfit: expectedSummary.totalProfit },
  );

  // 6. Static/asset checks.
  record("logo is under 100 KB", (await rawRequest("/images/logo.jpeg")).body.length < 100 * 1024, {});
  record("notification manager script exists", (await rawRequest("/js/notification-manager.js")).status === 200, {});
  const loginHtml = await rawRequest("/login", { acceptEncoding: "gzip, deflate, br" });
  record("html responses are compressed", Boolean(loginHtml.headers["content-encoding"]), { encoding: loginHtml.headers["content-encoding"] || null });
  record("static assets are cacheable", /max-age=\d+/.test((await rawRequest("/styles.css")).headers["cache-control"] || ""), {
    cacheControl: (await rawRequest("/styles.css")).headers["cache-control"] || null,
  });

  // 7. Notification API still returns the contract the client script consumes.
  const notifications = await jsonGet("/api/notifications", admin.cookie);
  const unread = await jsonGet("/api/notifications/unread-count", admin.cookie);
  record(
    "notification API contract intact",
    Array.isArray(notifications?.notifications) && typeof unread?.count === "number",
    { items: notifications?.notifications?.length ?? null, unread: unread?.count ?? null },
  );

  integrity = { checks, passed: checks.filter((c) => c.pass).length, total: checks.length };
}

// ---------- output ----------
fs.mkdirSync(OUT_DIR, { recursive: true });
const result = {
  label: LABEL,
  generatedAt: new Date().toISOString(),
  git: { branch: (await import("node:child_process")).execSync("git branch --show-current", { cwd: ROOT }).toString().trim(), sha: (await import("node:child_process")).execSync("git rev-parse HEAD", { cwd: ROOT }).toString().trim() },
  node: process.version,
  dataset: {
    projects: await Project.countDocuments(),
    editors: ctx.editors.length,
    clients: ctx.clientIds.length,
    notifications: notificationCount,
    hashedPasswordRounds: 10,
    ...distributions,
  },
  boot: { mongoMs: Math.round(appBootMs) },
  routes,
  explains,
  referenceDbWork: {
    fullCollectionLoadMs: fullLoadMs,
    docsLoaded: allProjects.length,
  },
  integrity,
  browser: browserRows,
};
fs.writeFileSync(path.join(OUT_DIR, `${LABEL}.json`), JSON.stringify(result, null, 2));

const pad = (v, n) => String(v).padStart(n);
console.log(`\n### ${LABEL}  (${result.dataset.projects} projects / ${result.dataset.editors} editors / ${result.dataset.notifications} notifications)`);
console.log("| path | status | bytes | wire(gzip) | median ms | queries | query ms | ejs ms |");
console.log("|---|---|---|---|---|---|---|---|");
for (const r of routes) {
  console.log(`| ${r.path} | ${r.status} | ${r.bytes} | ${r.wireBytes} | ${r.medianMs} | ${r.queries} | ${r.queryMs} | ${r.ejsMs} |`);
}
console.log("\nquery plans:");
for (const e of explains) {
  console.log(`  ${e.label}: ${e.stages} docs=${e.docsExamined} keys=${e.keysExamined} ret=${e.returned} ${e.executionMs}ms`);
}
console.log(`\nfull Project.find().lean(): ${fullLoadMs}ms (${allProjects.length} docs)`);
if (browserRows) {
  console.log("\n| page | TTFB | FCP | LCP | load | requests | transfer | DOM | 4xx |");
  console.log("|---|---|---|---|---|---|---|---|---|");
  for (const b of browserRows) {
    console.log(`| ${b.path} | ${b.ttfb} | ${b.fcp} | ${b.lcp ?? "-"} | ${b.load} | ${b.requests} | ${b.transferBytes} | ${b.domNodes} | ${b.failed.join(", ") || "-"} |`);
  }
}
if (integrity) {
  console.log("\nintegrity checks:");
  for (const check of integrity.checks) {
    console.log(`  ${check.pass ? "PASS" : "FAIL"}  ${check.name}`);
  }
  console.log(`  -> ${integrity.passed}/${integrity.total} passed`);
}

console.log(`\nresults -> performance-orchestrator/results/${LABEL}.json`);

await mongoose.disconnect();
await mongod.stop();
agent.destroy();
process.exit(0);
