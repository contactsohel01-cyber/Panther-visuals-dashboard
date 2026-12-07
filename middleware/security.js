// Request-integrity and authentication-throttling middleware.

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

function rejectsAsJson(req) {
  return req.accepts(["html", "json"]) === "json";
}

function firstHeader(value) {
  // Proxies may join repeated headers with commas; origin/referer are single values.
  return String(value).split(",")[0].trim();
}

function parseOrigin(value) {
  if (!value) return null;
  const raw = firstHeader(value);
  if (!raw || raw.toLowerCase() === "null") return null; // opaque/missing origin
  try {
    const url = new URL(raw);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url; // compare origin (protocol + host + port)
  } catch {
    return "invalid";
  }
}

function requestOrigin(req) {
  const host = firstHeader(req.get("host") || "");
  if (!host) return null;
  // req.protocol respects trust proxy (set in server.js only when opted in).
  const proto = req.protocol === "https" ? "https" : "http";
  try {
    return new URL(`${proto}://${host}`).origin;
  } catch {
    return null;
  }
}

// Cross-site request forgery defense for state-changing requests.
// Browsers send Origin on cross-site POSTs and Sec-Fetch-Site on modern
// browsers. Non-browser clients (integration tests, scripts) may send neither;
// those are allowed because they are not ambient-cookie CSRF vectors.
export function csrfOriginProtection(req, res, next) {
  if (SAFE_METHODS.has(req.method)) return next();

  const fetchSite = (req.get("sec-fetch-site") || "").toLowerCase();
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") {
    return reject(req, res, "Cross-site request blocked.");
  }

  // Prefer Origin; fall back to Referer (some agents omit Origin).
  const origin = parseOrigin(req.get("origin"));
  const referer = origin == null ? parseOrigin(req.get("referer")) : null;
  const source = origin !== null && origin !== "invalid" ? origin : referer;

  if (source === "invalid" || origin === "invalid") {
    // A malformed Origin/Referer header is not trustworthy.
    return reject(req, res, "Invalid request origin.");
  }

  if (source) {
    const expected = requestOrigin(req);
    if (!expected || source.origin !== expected) {
      return reject(req, res, "Cross-site request blocked.");
    }
  }

  return next();
}

function reject(req, res, message) {
  if (rejectsAsJson(req)) {
    return res.status(403).json({ error: message });
  }
  return res.status(403).type("text/plain").send(message);
}

// --- Login throttling -------------------------------------------------------
// Minimal in-process limiter: blocks an IP + email pair after repeated
// failures. It intentionally counts only failures, so normal successful logins
// are never throttled.

const WINDOW_MS = 15 * 60 * 1000;
const BLOCK_MS = 15 * 60 * 1000;
const MAX_FAILURES = 10;
const MAX_ENTRIES = 5000;

const attempts = new Map();

function attemptKey(req) {
  const email = String(req.body?.email || "").trim().toLowerCase();
  return `${req.ip || "unknown"}|${email}`;
}

function prune(now) {
  if (attempts.size <= MAX_ENTRIES) return;
  for (const [key, entry] of attempts) {
    if (entry.blockedUntil <= now && now - entry.firstAt > WINDOW_MS) {
      attempts.delete(key);
    }
  }
  // If still oversized, drop the oldest insertion-order entries.
  while (attempts.size > MAX_ENTRIES) {
    attempts.delete(attempts.keys().next().value);
  }
}

export function loginRateLimit(req, res, next) {
  const now = Date.now();
  prune(now);
  const entry = attempts.get(attemptKey(req));
  if (entry && entry.blockedUntil > now) {
    if (rejectsAsJson(req)) {
      return res
        .status(429)
        .json({ error: "Too many login attempts. Please try again later." });
    }
    req.flash("error", "Too many login attempts. Please try again later.");
    return res.redirect("/login");
  }
  if (entry && now - entry.firstAt > WINDOW_MS) {
    attempts.delete(attemptKey(req));
  }
  return next();
}

export function recordLoginFailure(req) {
  const now = Date.now();
  const key = attemptKey(req);
  const entry = attempts.get(key);
  if (!entry || now - entry.firstAt > WINDOW_MS) {
    attempts.set(key, { count: 1, firstAt: now, blockedUntil: 0 });
    return;
  }
  entry.count += 1;
  if (entry.count >= MAX_FAILURES) {
    entry.blockedUntil = now + BLOCK_MS;
  }
}

export function clearLoginFailures(req) {
  attempts.delete(attemptKey(req));
}

// Test seam only.
export function resetLoginRateLimiter() {
  attempts.clear();
}
