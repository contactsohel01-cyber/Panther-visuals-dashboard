// Owner Dashboard command centre: every metric card navigates to the exact
// records behind the metric, filters are server-side and clearable, and the
// destinations enforce the same authorization as direct navigation.
import { test, expect } from "@playwright/test";

const OWNER = { email: "owner@test.com", password: "password123" };
const MANAGER = { email: "admin@test.com", password: "password123" };
const EDITOR = { email: "editor@test.com", password: "password123" };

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

// Dashboard metric value by card label.
async function metricValue(page, label) {
  const card = page.locator("article.admin-metric", { has: page.locator("p", { hasText: label }) });
  return Number((await card.locator("h2").innerText()).trim());
}

function cardLink(page, label) {
  return page.locator("article.admin-metric", { has: page.locator("p", { hasText: label }) }).locator("a.admin-metric__link");
}

// Total reported by the shared pager ("N total"), or 0 for the empty state.
async function listedTotal(page) {
  const status = page.locator(".pager__status");
  if (await status.count()) {
    const m = (await status.first().innerText()).match(/(\d+)\s+total/);
    if (m) return Number(m[1]);
  }
  return 0;
}

test.describe("Owner Dashboard command centre", () => {
  test("project cards open the exact filtered records", async ({ page }) => {
    await login(page, OWNER);
    await openDashboard(page);
    const cases = [
      ["Projects Today", "today", null],
      ["Pending Assignment", "unassigned", "Pending Assignment"],
      ["Assigned", "assigned", "Assigned"],
      ["In Progress", "ongoing", "Ongoing"],
      ["Under Review", "review", "Submitted"],
      ["Completed", "completed", "Completed"],
    ];
    for (const [label, filter, badge] of cases) {
      const expected = await metricValue(page, label);
      await cardLink(page, label).click();
      await page.waitForLoadState("networkidle");
      expect(page.url()).toContain(`/admin/projects?filter=${filter}`);
      await expect(page.locator("select[name=filter]")).toHaveValue(filter);
      expect(await listedTotal(page)).toBe(expected);
      if (badge) {
        const badges = page.locator("tbody tr td:nth-child(6) .tag");
        for (let i = 0; i < (await badges.count()); i++) {
          await expect(badges.nth(i)).toHaveText(badge);
        }
      }
      await page.goBack();
      await page.waitForLoadState("networkidle");
    }
  });

  test("overdue card and banner open overdue projects", async ({ page }) => {
    await login(page, OWNER);
    await openDashboard(page);
    // Canonical seed has no overdue rows: card reads 0 and the destination is empty.
    expect(await metricValue(page, "Overdue Projects")).toBe(0);
    await expect(page.locator(".overdue-warning")).toHaveCount(0);
    await cardLink(page, "Overdue Projects").click();
    await page.waitForLoadState("networkidle");
    expect(page.url()).toContain("/admin/projects?filter=overdue");
    await expect(page.locator("select[name=filter]")).toHaveValue("overdue");
    await expect(page.getByText("No projects match the current filter.")).toBeVisible();
  });

  test("payment cards open the payment management lists", async ({ page }) => {
    await login(page, OWNER);
    await openDashboard(page);
    // payment.editor.status defaults to "pending" (schema), so the metric and
    // the actionable list agree exactly.
    const waiting = await metricValue(page, "Waiting Payment");
    expect(waiting).toBeGreaterThan(0);
    await cardLink(page, "Waiting Payment").click();
    await page.waitForLoadState("networkidle");
    expect(page.url()).toContain("/admin/payment-status?list=editorPending");
    await expect(page.locator(".editor-tab.is-active")).toContainText("Editor");
    await expect(page.locator(".editor-tab.is-active")).toContainText("Pending");
    const pendingRows = page.locator("table tbody tr");
    expect(await pendingRows.count()).toBe(waiting);
    for (let i = 0; i < (await pendingRows.count()); i++) {
      await expect(pendingRows.nth(i).locator("td:nth-child(8) .tag")).toHaveText("Pending");
    }
    await page.goBack();
    await page.waitForLoadState("networkidle");
    const done = await metricValue(page, "Payments Done");
    await cardLink(page, "Payments Done").click();
    await page.waitForLoadState("networkidle");
    expect(page.url()).toContain("/admin/payment-status?list=editorPaid");
    await expect(page.locator(".editor-tab.is-active")).toContainText("Editor");
    await expect(page.locator(".editor-tab.is-active")).toContainText("Paid");
    if (done === 0) {
      await expect(page.getByText("No records in this list.")).toBeVisible();
    } else {
      const doneRows = page.locator("table tbody tr");
      expect(await doneRows.count()).toBe(done);
      for (let i = 0; i < (await doneRows.count()); i++) {
        await expect(doneRows.nth(i).locator("td:nth-child(8) .tag")).toHaveText("Paid");
      }
    }
  });

  test("editor cards filter the editor list by availability", async ({ page }) => {
    await login(page, OWNER);
    await openDashboard(page);
    const cases = [["Editors Available", "available"], ["Editors Busy", "busy"], ["Editors on Leave", "on_leave"]];
    for (const [label, availability] of cases) {
      const expected = await metricValue(page, label);
      await cardLink(page, label).click();
      await page.waitForLoadState("networkidle");
      expect(page.url()).toContain(`/admin/editors?availability=${availability}`);
      await expect(page.locator("select[name=availability]")).toHaveValue(availability);
      const rows = page.locator("table tbody tr");
      if (expected === 0) {
        await expect(page.getByText("No editors found.")).toBeVisible();
      } else {
        expect(await rows.count()).toBe(expected);
      }
      await page.goBack();
      await page.waitForLoadState("networkidle");
    }
  });

  test("workload cards open the editor and deadlines open the project", async ({ page }) => {
    await login(page, OWNER);
    await openDashboard(page);
    const editorName = (await page.locator(".workload-card__name a").first().innerText()).trim();
    await page.locator(".workload-card__name a").first().click();
    await page.waitForLoadState("networkidle");
    expect(page.url()).toMatch(/\/admin\/editors\/[a-f0-9]{24}/);
    await expect(page.locator(".admin-page-head h1, h1").first()).toContainText(editorName.split(" ")[0]);
  });

  test("overdue banner appears from real data and links to overdue records", async ({ page }) => {
    await login(page, OWNER);
    // Create an overdue project through the real create route.
    const created = await page.evaluate(async () => {
      const res = await fetch("/admin/projects", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          clientName: "Probe Client",
          projectName: "ZZZ Probe Overdue",
          projectFilesLink: "https://drive.google.com/probe",
          assetsFolderLink: "https://drive.google.com/probe-assets",
          priority: "high",
          dueDate: "2000-01-01",
        }).toString(),
      });
      return res.status;
    });
    expect(created).toBe(200);
    // And a due-soon project so the deadlines panel has a real navigation target.
    const created2 = await page.evaluate(async () => {
      const res = await fetch("/admin/projects", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          clientName: "Probe Client",
          projectName: "ZZZ Probe Upcoming",
          projectFilesLink: "https://drive.google.com/probe2",
          assetsFolderLink: "https://drive.google.com/probe2-assets",
          priority: "medium",
          dueDate: new Date(Date.now() + 86400000).toISOString().slice(0, 10),
        }).toString(),
      });
      return res.status;
    });
    expect(created2).toBe(200);

    await openDashboard(page);
    expect(await metricValue(page, "Overdue Projects")).toBeGreaterThanOrEqual(1);
    const banner = page.locator(".overdue-warning");
    await expect(banner).toBeVisible();
    await expect(banner.locator("a")).toHaveAttribute("href", "/admin/projects?filter=overdue");
    await banner.locator("a").click();
    await page.waitForLoadState("networkidle");
    expect(page.url()).toContain("/admin/projects?filter=overdue");
    await expect(page.locator("table tbody")).toContainText("ZZZ Probe Overdue");

    // Upcoming deadline navigates to its project.
    await openDashboard(page);
    const deadline = page.locator(".deadline-item__info strong a").first();
    await expect(deadline).toBeVisible();
    await deadline.click();
    await page.waitForLoadState("networkidle");
    expect(page.url()).toMatch(/\/admin\/projects\/[a-f0-9]{24}/);
  });

  test("filtered destinations survive refresh and back navigation", async ({ page }) => {
    await login(page, OWNER);
    await page.goto("/admin/projects?filter=assigned");
    await page.waitForLoadState("networkidle");
    const first = await listedTotal(page);
    await page.reload();
    await page.waitForLoadState("networkidle");
    expect(await listedTotal(page)).toBe(first);
    expect(page.url()).toContain("filter=assigned");
    await page.goto("/admin");
    await page.waitForLoadState("networkidle");
    await cardLink(page, "Assigned").click();
    await page.waitForLoadState("networkidle");
    await page.goBack();
    await page.waitForLoadState("networkidle");
    expect(page.url()).toMatch(/\/admin\/?$/);
  });

  test("filters clear back to the full listings", async ({ page }) => {
    await login(page, OWNER);
    await page.goto("/admin/projects?filter=completed");
    await page.waitForLoadState("networkidle");
    await expect(page.locator('.admin-filter-bar a.btn--outline[href="/admin/projects"]')).toBeVisible();
    await page.locator('.admin-filter-bar a.btn--outline[href="/admin/projects"]').click();
    await page.waitForLoadState("networkidle");
    expect(new URL(page.url()).pathname).toBe("/admin/projects");
    await page.goto("/admin/editors?availability=available");
    await page.waitForLoadState("networkidle");
    await page.locator('.admin-filter-bar a.btn--outline[href="/admin/editors"]').click();
    await page.waitForLoadState("networkidle");
    expect(new URL(page.url()).pathname).toBe("/admin/editors");
  });

  test("many filtered records paginate without losing the filter", async ({ page }) => {
    await login(page, OWNER);
    for (let i = 0; i < 26; i++) {
      const status = await page.evaluate(async (n) => {
        const res = await fetch("/admin/projects", {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            clientName: "Probe Client",
            projectName: `ZZZ Probe Bulk ${n}`,
            projectFilesLink: "https://drive.google.com/probe",
            assetsFolderLink: "https://drive.google.com/probe-assets",
            priority: "low",
          }).toString(),
        });
        return res.status;
      }, i);
      expect(status).toBe(200);
    }
    await page.goto("/admin/workspace?tab=my");
    await page.waitForLoadState("networkidle");
    const pager = page.locator(".pager__status");
    await expect(pager.first()).toContainText("total");
    const total = Number((await pager.first().innerText()).match(/(\d+)\s+total/)[1]);
    expect(total).toBeGreaterThan(25);
    await page.locator('.pager a[rel="next"]').click();
    await page.waitForLoadState("networkidle");
    expect(page.url()).toContain("tab=my");
    expect(page.url()).toContain("page=2");
  });

  test("invalid filter values fall back safely", async ({ page }) => {
    await login(page, OWNER);
    await page.goto("/admin/projects?filter=bogus");
    await page.waitForLoadState("networkidle");
    expect(await listedTotal(page)).toBeGreaterThan(0);
    await page.goto("/admin/editors?availability=bogus");
    await page.waitForLoadState("networkidle");
    await expect(page.locator("select[name=availability]")).toHaveValue("all");
  });

  test("destinations keep the same authorization as direct navigation", async ({ page }) => {
    await login(page, EDITOR);
    await page.goto("/admin/projects?filter=assigned");
    await expect(page.locator("table.table")).toHaveCount(0);
    await page.goto("/admin");
    await expect(page.locator("body.layout-owner")).toHaveCount(0);

    await login(page, MANAGER);
    // The payment console is shared with Managers (pre-existing); only the
    // financial dashboard is Owner-only. Managers keep project-filter access.
    await page.goto("/admin/payment-status?list=editorPending");
    await page.waitForLoadState("networkidle");
    expect(page.url()).toContain("/admin/payment-status");
    await page.goto("/admin/financial-dashboard");
    await expect(page.getByRole("heading", { name: "Financial Dashboard" })).toHaveCount(0);
    // Managers share the project filters (same authorization as direct navigation).
    await page.goto("/admin/projects?filter=overdue");
    await page.waitForLoadState("networkidle");
    expect(page.url()).toContain("filter=overdue");
  });

  test("cleanup probe projects", async ({ page }) => {
    await login(page, OWNER);
    // Remove everything this file created so shared suites keep exact counts.
    for (let guard = 0; guard < 5; guard++) {
      await page.goto("/admin/projects?q=ZZZ+Probe");
      await page.waitForLoadState("networkidle");
      const ids = await page
        .locator("tbody tr td:first-child a.admin-link")
        .evaluateAll((links) => links.map((a) => a.getAttribute("href").split("/").pop()));
      if (!ids.length) break;
      for (const id of ids) {
        await page.evaluate(
          async (pid) => { await fetch(`/admin/projects/${pid}/delete`, { method: "POST" }); },
          id,
        );
      }
    }
    await page.goto("/admin/projects?q=ZZZ+Probe");
    await page.waitForLoadState("networkidle");
    await expect(page.getByText("No projects match the current filter.")).toBeVisible();
  });

  test("cards expose hover affordance and full keyboard operation", async ({ page }) => {
    await login(page, OWNER);
    await openDashboard(page);
    const link = cardLink(page, "Projects Today");
    await link.hover();
    await expect
      .poll(
        async () =>
          page.evaluate(
            () =>
              getComputedStyle(
                document.querySelector(
                  ".admin-metrics--projects .admin-metric__link span",
                ),
              ).opacity,
          ),
        { timeout: 5000 },
      )
      .toBe("1");
    await page.screenshot({ path: "tests/qa-screenshots/owner-dashboard/command-hover.png" });

    // Keyboard: tab to the card link, see the focus ring, activate with Enter.
    let focused = false;
    for (let i = 0; i < 80 && !focused; i++) {
      await page.keyboard.press("Tab");
      const label = await page.evaluate(() => document.activeElement?.getAttribute?.("aria-label"));
      focused = !!label && label.includes("assigned projects");
    }
    expect(focused).toBe(true);
    await page.screenshot({ path: "tests/qa-screenshots/owner-dashboard/command-focus.png" });
    await page.keyboard.press("Enter");
    await page.waitForURL("**/admin/projects?filter=assigned");
    expect(page.url()).toContain("/admin/projects?filter=assigned");
  });

  test("reference screenshots of the command centre", async ({ page }) => {
    await login(page, OWNER);
    await openDashboard(page);
    await page.screenshot({ path: "tests/qa-screenshots/owner-dashboard/command-dashboard.png" });
    await cardLink(page, "Overdue Projects").click();
    await page.waitForLoadState("networkidle");
    await page.screenshot({ path: "tests/qa-screenshots/owner-dashboard/command-overdue.png" });
    await page.goto("/admin/payment-status?list=editorPending");
    await page.waitForLoadState("networkidle");
    await page.screenshot({ path: "tests/qa-screenshots/owner-dashboard/command-payments.png" });
  });
});
