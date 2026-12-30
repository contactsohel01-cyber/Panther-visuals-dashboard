// Owner Dashboard visual regression: layout geometry, reference arrangement,
// responsive behavior, and role visibility on the real /admin page.
import { test, expect } from "@playwright/test";

const USERS = {
  owner: { email: "owner@test.com", password: "password123" },
  manager: { email: "admin@test.com", password: "password123" },
  editor: { email: "editor@test.com", password: "password123" },
};

async function login(page, user) {
  await page.goto("/login");
  await page.waitForSelector("input[name=email]");
  await page.fill("input[name=email]", user.email);
  await page.fill("input[name=password]", user.password);
  await page.click("button.btn--full");
  await page.waitForLoadState("networkidle");
}

async function openDashboard(page) {
  await page.goto("/admin");
  await page.waitForLoadState("networkidle");
  await expect(page.locator(".admin-page-head h1")).toHaveText("Dashboard");
}

async function layoutMetrics(page) {
  return page.evaluate(() => {
    const r = (s) => {
      const e = document.querySelector(s);
      if (!e) return null;
      const b = e.getBoundingClientRect();
      return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) };
    };
    const cols = (s) => {
      const e = document.querySelector(s);
      return e ? getComputedStyle(e).gridTemplateColumns.split(" ").filter(Boolean).length : 0;
    };
    return {
      topbar: r(".topbar"),
      sidebar: r(".admin-sidebar"),
      main: r(".admin-main"),
      bodyClass: document.body.className,
      projCols: cols(".admin-metrics--projects"),
      edCols: cols(".admin-metrics--editors"),
      projCards: document.querySelectorAll(".admin-metrics--projects .admin-metric").length,
      edCards: document.querySelectorAll(".admin-metrics--editors .admin-metric").length,
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  });
}

test.describe("Owner Dashboard reference layout", () => {
  test("owner sees the Dashboard with navbar, sidebar and New Project action", async ({ page }) => {
    const consoleErrors = [];
    page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text()); });
    const failed = [];
    page.on("requestfailed", (r) => failed.push(r.url()));
    await login(page, USERS.owner);
    await openDashboard(page);

    await expect(page.locator("body")).toHaveClass(/layout-owner/);
    await expect(page.locator(".topbar .brand")).toContainText("Panther Corporation");
    await expect(page.locator(".topbar")).toBeVisible();
    await expect(page.locator('[data-notif-bell]')).toBeVisible();
    await expect(page.locator('form[action="/logout"]')).toBeVisible();
    await expect(page.locator('a.btn[href="/admin/projects/new"]')).toBeVisible();
    await expect(page.locator(".admin-sidebar")).toBeVisible();
    await expect(page.locator('.admin-sidebar__link[href="/admin"].is-active')).toBeVisible();
    // Reference sidebar for the owner: no separate Workspace link, no sidebar brand lockup.
    await expect(page.locator('.admin-sidebar__link[href="/admin/workspace"]')).toHaveCount(0);
    await expect(page.locator(".admin-sidebar .admin-brand")).toHaveCount(0);
    // Owner-only links present.
    for (const href of ["/admin/managers", "/admin/financial-dashboard", "/admin/payment-status", "/admin/manager-commissions", "/admin/analytics"]) {
      await expect(page.locator(`.admin-sidebar__link[href="${href}"]`)).toHaveCount(1);
    }
    await expect(page.locator('.admin-metric__link[href="/admin/payment-status?list=jrAdminPending&page=1"]')).toBeVisible();
    expect(consoleErrors).toEqual([]);
    expect(failed).toEqual([]);
  });

  test("metric groups follow the 5 + 4 and 4-card reference arrangement", async ({ page }) => {
    await login(page, USERS.owner);
    await openDashboard(page);
    await expect(page.locator(".admin-metrics--projects .admin-metric")).toHaveCount(9);
    await expect(page.locator(".admin-metrics--editors .admin-metric")).toHaveCount(4);
    const m = await layoutMetrics(page);
    expect(m.projCols).toBe(5);
    expect(m.edCols).toBe(4);
    // Two-panel lower dashboard.
    await expect(page.locator(".admin-panel--workload")).toBeVisible();
    await expect(page.locator(".admin-panel--deadlines")).toBeVisible();
    // Overdue banner only renders from real data; when present it links out.
    if (await page.locator(".overdue-warning").count()) {
      await expect(page.locator('.overdue-warning a[href="/admin/projects?filter=overdue"]')).toBeVisible();
    }
  });

  test("content starts right of the sidebar, sidebar below the navbar", async ({ page }) => {
    await login(page, USERS.owner);
    await openDashboard(page);
    const m = await layoutMetrics(page);
    expect(m.topbar.x).toBe(0);
    expect(m.sidebar.x).toBe(0);
    // Fixed sidebar top tracks the 64px navbar; 1px tolerance covers the
    // navbar's bottom border, which the sidebar intentionally tucks under.
    expect(Math.abs(m.sidebar.y - ((m.topbar && m.topbar.h) || 0))).toBeLessThanOrEqual(1);
    expect(m.main.x).toBeGreaterThanOrEqual(m.sidebar.x + m.sidebar.w);
    expect(m.overflow).toBeLessThanOrEqual(1);
  });

  const widths = [
    [1920, 1080, "1920"],
    [1440, 900, "1440"],
    [1280, 800, "1280"],
    [1024, 768, "1024"],
    [768, 1024, "768"],
    [390, 844, "390"],
  ];
  for (const [w, h, tag] of widths) {
    test(`viewport ${tag} renders without overflow`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: h });
      await login(page, USERS.owner);
      await openDashboard(page);
      const m = await layoutMetrics(page);
      expect(m.overflow).toBeLessThanOrEqual(1);
      await page.screenshot({ path: `tests/qa-screenshots/owner-dashboard/dashboard-${tag}.png`, fullPage: w < 1440 });
    });
  }

  test("mobile drawer opens and closes", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await login(page, USERS.owner);
    await openDashboard(page);
    const sidebar = page.locator(".admin-sidebar");
    await expect(sidebar).not.toBeInViewport();
    await page.locator("[data-sidebar-toggle]").click();
    await expect(page.locator("body")).toHaveClass(/is-sidebar-open/);
    await page.keyboard.press("Escape");
    await expect(page.locator("body")).not.toHaveClass(/is-sidebar-open/);
  });

  test("manager keeps admin navigation without owner links", async ({ page }) => {
    await login(page, USERS.manager);
    await page.goto("/admin");
    await page.waitForLoadState("networkidle");
    // A manager must not see owner-only destinations.
    await expect(page.locator('.admin-sidebar__link[href="/admin/managers"]')).toHaveCount(0);
    await expect(page.locator('.admin-sidebar__link[href="/admin/financial-dashboard"]')).toHaveCount(0);
    // ...but keeps the workspace entry point the owner sidebar omits.
    await expect(page.locator('.admin-sidebar__link[href="/admin/workspace"]')).toHaveCount(1);
  });

  test("editor is kept off the owner dashboard", async ({ page }) => {
    await login(page, USERS.editor);
    await page.goto("/admin");
    await expect(page.locator("body.layout-owner")).toHaveCount(0);
  });
});
