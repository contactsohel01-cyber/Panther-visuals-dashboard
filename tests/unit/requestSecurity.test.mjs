import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import {
  csrfOriginProtection,
  loginRateLimit,
  recordLoginFailure,
  clearLoginFailures,
  resetLoginRateLimiter,
} from "../../middleware/security.js";
import { encryptSensitive } from "../../utils/crypto.js";
import { establishSession } from "../../config/session.js";

function mockReq({ method = "POST", origin, referer, fetchSite, host = "app.test", protocol = "http", email = "a@test.com", json = true } = {}) {
  return {
    method,
    ip: "127.0.0.1",
    body: { email },
    protocol,
    get(name) {
      const key = String(name).toLowerCase();
      if (key === "origin") return origin;
      if (key === "referer") return referer;
      if (key === "sec-fetch-site") return fetchSite;
      if (key === "host") return host;
      return undefined;
    },
    accepts: () => (json ? "json" : "html"),
    flash: () => {},
  };
}

function mockRes() {
  return {
    statusCode: 200,
    body: null,
    redirectTo: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
    redirect(to) {
      this.redirectTo = to;
      return this;
    },
    type() {
      return this;
    },
    send(body) {
      this.body = body;
      return this;
    },
  };
}

beforeEach(() => resetLoginRateLimiter());

test("CSRF protection allows safe and non-browser requests", () => {
  for (const req of [mockReq({ method: "GET" }), mockReq({ method: "POST" })]) {
    let called = 0;
    csrfOriginProtection(req, mockRes(), () => called++);
    assert.equal(called, 1);
  }
});

test("CSRF protection allows same-origin requests", () => {
  for (const req of [
    mockReq({ origin: "https://app.test", host: "app.test", protocol: "https" }),
    mockReq({ referer: "https://app.test/admin/projects", host: "app.test", protocol: "https" }),
    mockReq({ fetchSite: "same-origin", host: "app.test", protocol: "https" }),
    mockReq({ origin: "http://localhost:7000", host: "localhost:7000", protocol: "http" }),
    mockReq({ origin: "http://127.0.0.1:7000", host: "127.0.0.1:7000", protocol: "http" }),
    // "null" is the literal Origin value browsers send for opaque origins; treat as no usable origin.
    mockReq({ origin: "null", host: "localhost:7000", protocol: "http" }),
    mockReq({ origin: "null", referer: "http://localhost:7000/login", host: "localhost:7000", protocol: "http" }),
  ]) {
    let called = 0;
    csrfOriginProtection(req, mockRes(), () => called++);
    assert.equal(called, 1);
  }
});

test("CSRF protection rejects cross-origin and cross-site requests", () => {
  for (const req of [
    mockReq({ origin: "https://evil.test" }),
    mockReq({ referer: "https://evil.test/x" }),
    mockReq({ fetchSite: "cross-site" }),
    mockReq({ origin: "not a url" }),
    // localhost/127.0.0.1 are different origins; do not conflate them.
    mockReq({ origin: "http://127.0.0.1:7000", host: "localhost:7000" }),
    mockReq({ origin: "http://localhost:7000", host: "127.0.0.1:7000" }),
  ]) {
    const res = mockRes();
    let called = 0;
    csrfOriginProtection(req, res, () => called++);
    assert.equal(called, 0);
    assert.equal(res.statusCode, 403);
  }
});

test("login throttling blocks an IP+email after ten failures and clears on success", () => {
  const req = mockReq({ email: "victim@test.com" });
  for (let i = 0; i < 10; i++) recordLoginFailure(req);

  const blocked = mockRes();
  let called = 0;
  loginRateLimit(req, blocked, () => called++);
  assert.equal(called, 0);
  assert.equal(blocked.statusCode, 429);

  clearLoginFailures(req);
  const allowed = mockRes();
  loginRateLimit(req, allowed, () => called++);
  assert.equal(called, 1);
  assert.equal(allowed.statusCode, 200);
});

test("login throttling is scoped per email and does not affect other accounts", () => {
  const attacker = mockReq({ email: "victim@test.com" });
  for (let i = 0; i < 10; i++) recordLoginFailure(attacker);

  const other = mockReq({ email: "other@test.com" });
  let called = 0;
  loginRateLimit(other, mockRes(), () => called++);
  assert.equal(called, 1);
});

test("establishSession regenerates the session before storing the user id", async () => {
  let regenerated = false;
  let saved = false;
  const req = {
    session: {
      regenerate(cb) {
        regenerated = true;
        cb();
      },
      save(cb) {
        saved = true;
        cb();
      },
    },
  };
  await establishSession(req, "user-123");
  assert.equal(regenerated, true);
  assert.equal(saved, true);
  assert.equal(req.session.userId, "user-123");
});

test("every encryption uses a fresh nonce and ciphertext", () => {
  process.env.BANK_DETAILS_KEY = "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";
  const a = encryptSensitive("123456789012");
  const b = encryptSensitive("123456789012");
  assert.notEqual(a, b);
  assert.notEqual(a.split(":")[1], b.split(":")[1]);
});
