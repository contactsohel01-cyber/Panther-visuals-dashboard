import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePage, paginate, pageHref, escapeRegex, DEFAULT_PAGE_SIZE } from "../../utils/admin.js";

test("parsePage falls back to page 1 for anything unusable", () => {
  for (const value of [undefined, null, "", "abc", "0", "-3", "1.5"]) {
    assert.equal(parsePage(value), 1, `parsePage(${JSON.stringify(value)})`);
  }
  assert.equal(parsePage("4"), 4);
  assert.equal(parsePage(7), 7);
});

test("paginate clamps the page into range and reports neighbours", () => {
  const first = paginate(120, 1);
  assert.equal(first.pages, Math.ceil(120 / DEFAULT_PAGE_SIZE));
  assert.equal(first.page, 1);
  assert.equal(first.skip, 0);
  assert.equal(first.hasPrev, false);
  assert.equal(first.hasNext, true);

  const second = paginate(120, 2);
  assert.equal(second.skip, DEFAULT_PAGE_SIZE);
  assert.equal(second.hasPrev, true);

  const last = paginate(120, 99);
  assert.equal(last.page, last.pages);
  assert.equal(last.hasNext, false);
  assert.equal(last.skip, (last.pages - 1) * DEFAULT_PAGE_SIZE);

  const empty = paginate(0, 5);
  assert.equal(empty.pages, 1);
  assert.equal(empty.page, 1);
  assert.equal(empty.total, 0);
  assert.equal(empty.hasPrev, false);
  assert.equal(empty.hasNext, false);
});

test("pageHref keeps active filters and drops empty ones", () => {
  assert.equal(
    pageHref("/admin/projects", { q: "acme", filter: "active", type: "" }, 3),
    "/admin/projects?q=acme&filter=active&page=3",
  );
  assert.equal(pageHref("/admin/projects", { q: "" }, 1), "/admin/projects?page=1");
  // A stale page parameter is replaced, never duplicated.
  assert.equal(pageHref("/admin/workspace", { tab: "my", page: 9 }, 2), "/admin/workspace?tab=my&page=2");
});

test("escapeRegex neutralises user-supplied patterns", () => {
  assert.equal(escapeRegex("a.b*c"), "a\\.b\\*c");
  assert.equal(escapeRegex("("), "\\(");
  // The escaped value is a safe literal for RegExp.
  assert.doesNotThrow(() => new RegExp(escapeRegex("([unclosed")));
});
