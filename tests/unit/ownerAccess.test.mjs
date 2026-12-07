import { test } from "node:test";
import assert from "node:assert/strict";
import { requireOwner } from "../../middleware/auth.js";

function mockReq(user, accepts) {
  return { user, accepts: () => accepts, flash: () => {} };
}

function mockRes() {
  const res = {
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
  };
  return res;
}

test("requireOwner allows the Owner through", () => {
  const req = mockReq({ role: "owner" }, "html");
  const res = mockRes();
  let called = 0;
  requireOwner(req, res, () => called++);
  assert.equal(called, 1);
  assert.equal(res.statusCode, 200);
});

test("requireOwner rejects Admin/Manager API requests with 403", () => {
  const req = mockReq({ role: "admin" }, "json");
  const res = mockRes();
  let called = 0;
  requireOwner(req, res, () => called++);
  assert.equal(called, 0);
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.error, "Owner access only.");
});

test("requireOwner rejects unauthenticated API requests with 403", () => {
  const req = mockReq(undefined, "json");
  const res = mockRes();
  let called = 0;
  requireOwner(req, res, () => called++);
  assert.equal(called, 0);
  assert.equal(res.statusCode, 403);
});

test("requireOwner keeps the HTML redirect convention for UI requests", () => {
  const req = mockReq({ role: "admin" }, "html");
  const res = mockRes();
  let called = 0;
  requireOwner(req, res, () => called++);
  assert.equal(called, 0);
  assert.equal(res.redirectTo, "/");
});
