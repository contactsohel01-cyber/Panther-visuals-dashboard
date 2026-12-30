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
    await waitForSoftNav(page);
}

async function openDashboard(page) {
  await page.goto("/admin");
  await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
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


async function waitForSoftNav(page) {
  await page.waitForFunction(
    () => !document.documentElement.classList.contains("soft-nav-pending"),
    { timeout: 15000 },
  );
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
    await waitForSoftNav(page);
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
    await waitForSoftNav(page);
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
    await waitForSoftNav(page);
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
    await waitForSoftNav(page);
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
    await waitForSoftNav(page);
    const done = await metricValue(page, "Payments Done");
    await cardLink(page, "Payments Done").click();
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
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
    await waitForSoftNav(page);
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
    await waitForSoftNav(page);
    }
  });

  test("workload cards open the editor and deadlines open the project", async ({ page }) => {
    await login(page, OWNER);
    await openDashboard(page);
    const editorName = (await page.locator(".workload-card__name a").first().innerText()).trim();
    await page.locator(".workload-card__name a").first().click();
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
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
    await waitForSoftNav(page);
    expect(page.url()).toContain("/admin/projects?filter=overdue");
    await expect(page.locator("table tbody")).toContainText("ZZZ Probe Overdue");

    // Upcoming deadline navigates to its project.
    await openDashboard(page);
    const deadline = page.locator(".deadline-item__info strong a").first();
    await expect(deadline).toBeVisible();
    await deadline.click();
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
    expect(page.url()).toMatch(/\/admin\/projects\/[a-f0-9]{24}/);
  });

  test("filtered destinations survive refresh and back navigation", async ({ page }) => {
    await login(page, OWNER);
    await page.goto("/admin/projects?filter=assigned");
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
    const first = await listedTotal(page);
    await page.reload();
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
    expect(await listedTotal(page)).toBe(first);
    expect(page.url()).toContain("filter=assigned");
    await page.goto("/admin");
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
    await cardLink(page, "Assigned").click();
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
    await page.goBack();
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
    expect(page.url()).toMatch(/\/admin\/?$/);
  });

  test("filters clear back to the full listings", async ({ page }) => {
    await login(page, OWNER);
    await page.goto("/admin/projects?filter=completed");
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
    await expect(page.locator('.admin-filter-bar a.btn--outline[href="/admin/projects"]')).toBeVisible();
    await page.locator('.admin-filter-bar a.btn--outline[href="/admin/projects"]').click();
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
    expect(new URL(page.url()).pathname).toBe("/admin/projects");
    await page.goto("/admin/editors?availability=available");
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
    await page.locator('.admin-filter-bar a.btn--outline[href="/admin/editors"]').click();
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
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
    await waitForSoftNav(page);
    const pager = page.locator(".pager__status");
    await expect(pager.first()).toContainText("total");
    const total = Number((await pager.first().innerText()).match(/(\d+)\s+total/)[1]);
    expect(total).toBeGreaterThan(25);
    await page.locator('.pager a[rel="next"]').click();
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
    expect(page.url()).toContain("tab=my");
    expect(page.url()).toContain("page=2");
  });

  test("invalid filter values fall back safely", async ({ page }) => {
    await login(page, OWNER);
    await page.goto("/admin/projects?filter=bogus");
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
    expect(await listedTotal(page)).toBeGreaterThan(0);
    await page.goto("/admin/editors?availability=bogus");
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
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
    await waitForSoftNav(page);
    expect(page.url()).toContain("/admin/payment-status");
    await page.goto("/admin/financial-dashboard");
    await expect(page.getByRole("heading", { name: "Financial Dashboard" })).toHaveCount(0);
    // Managers share the project filters (same authorization as direct navigation).
    await page.goto("/admin/projects?filter=overdue");
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
    expect(page.url()).toContain("filter=overdue");
  });

  test("Manager Commissions card syncs payment status and commissions page through Pay", async ({ page }) => {
    await login(page, OWNER);
    const card = page.locator("article.admin-metric", { has: page.locator("p", { hasText: "Manager Commissions" }) });
    const cardPendingCount = async () => {
      const text = (await card.locator("h2").innerText()).trim();
      if (/^0 pending/i.test(text)) return 0;
      const match = text.match(/^(\d+)\s*·/);
      expect(match, `unexpected Manager Commissions card value: ${text}`).toBeTruthy();
      return Number(match[1]);
    };

    await openDashboard(page);
    await expect(card).toBeVisible();
    await expect(card.locator('a.admin-metric__link[href="/admin/payment-status?list=jrAdminPending&page=1"]')).toBeVisible();
    const baselinePending = await cardPendingCount();

    await page.goto("/admin/projects/new");
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
    const managerValue = await page
      .locator("#supervisor option")
      .filter({ hasText: "Test Admin" })
      .getAttribute("value");
    expect(managerValue).toBeTruthy();

    const createFixture = async (projectName, rateValue) => {
      const created = await page.evaluate(async ({ managerId, name, value }) => {
        const res = await fetch("/admin/projects", {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            clientName: "Test Client Inc",
            projectName: name,
            projectFilesLink: "https://drive.google.com/commission-sync",
            priority: "medium",
            supervisor: managerId,
            commissionRateType: "fixed",
            commissionRateValue: value,
            clientAmount: "5000",
          }).toString(),
        });
        const html = await res.text();
        const match = res.url.match(/\/admin\/projects\/([a-f0-9]{24})/) || html.match(/\/admin\/projects\/([a-f0-9]{24})/);
        return { status: res.status, id: match ? match[1] : null };
      }, { managerId: managerValue, name: projectName, value: rateValue });
      expect(created.status).toBe(200);
      expect(created.id).toBeTruthy();
      return created.id;
    };

    let projectA = null;
    let projectB = null;
    try {
      projectA = await createFixture("ZZZ Commission Sync Project", "1300");

      await openDashboard(page);
      const afterCreate = await cardPendingCount();
      expect(afterCreate).toBe(baselinePending + 1);
      if (baselinePending === 0) expect(afterCreate).toBe(1);
      await expect(card.locator("h2")).toContainText("₹1300.00 pending");

      await Promise.all([
        page.waitForURL(/\/admin\/payment-status\?list=jrAdminPending&page=1/),
        card.locator('a.admin-metric__link[href="/admin/payment-status?list=jrAdminPending&page=1"]').click(),
      ]);
      await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
      expect(new URL(page.url()).pathname).toBe("/admin/payment-status");
      expect(page.url()).toContain("list=jrAdminPending");
      await expect(page.locator(".editor-tab.is-active")).toContainText("Manager — Pending");

      const pendingRow = page.locator("table.table tbody tr", { hasText: "ZZZ Commission Sync Project" }).first();
      await expect(pendingRow).toBeVisible();
      await expect(pendingRow).toContainText("Test Admin");
      await expect(pendingRow).toContainText("₹1300.00");
      await expect(pendingRow).toContainText("Pending");
      await expect(pendingRow.locator(".js-pay-project")).toBeVisible();

      await page.goto("/admin/manager-commissions?q=ZZZ+Commission+Sync+Project");
      await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
      const outerRows = page.locator(".admin-panel .overflow-auto > table.table > tbody > tr");
      const commissionRow = outerRows.filter({ hasText: "ZZZ Commission Sync Project" }).first();
      await expect(commissionRow).toBeVisible();
      await expect(commissionRow).toContainText("Test Admin");
      await expect(commissionRow).toContainText("Fixed");
      await expect(commissionRow).toContainText("₹1300.00");
      await expect(commissionRow).toContainText("pending");
      await expect(commissionRow.locator(".js-pay-project")).toBeVisible();

      await page.goto("/admin/manager-commissions?status=paid");
      await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
      await expect(outerRows.filter({ hasText: "ZZZ Commission Sync Project" })).toHaveCount(0);
      await expect(page.getByText("No manager commissions match your filters")).toBeVisible();

      await page.goto("/admin/manager-commissions?status=pending");
      await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
      await expect(outerRows.filter({ hasText: "ZZZ Commission Sync Project" }).first()).toBeVisible();

      // Pay from the Payment Status Manager — Pending tab via /commission/paid.
      await page.goto("/admin/payment-status?list=jrAdminPending&page=1");
      await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
      const payRow = page.locator("table.table tbody tr", { hasText: "ZZZ Commission Sync Project" }).first();
      page.once("dialog", (dialog) => dialog.accept());
      await Promise.all([
        page.waitForNavigation({ waitUntil: "networkidle" }),
        payRow.locator(".js-pay-project").click(),
      ]);
      await expect(page.locator("table.table tbody tr", { hasText: "ZZZ Commission Sync Project" })).toHaveCount(0);

      await page.goto("/admin/payment-status?list=jrAdminPaid&page=1");
      await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
      await expect(page.locator(".editor-tab.is-active")).toContainText("Manager — Paid");
      const paidStatusRow = page.locator("table.table tbody tr", { hasText: "ZZZ Commission Sync Project" }).first();
      await expect(paidStatusRow).toBeVisible();
      await expect(paidStatusRow).toContainText("Paid");

      await page.goto("/admin/manager-commissions?status=paid");
      await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
      const paidCommissionRow = page
        .locator(".admin-panel .overflow-auto > table.table > tbody > tr", { hasText: "ZZZ Commission Sync Project" })
        .first();
      await expect(paidCommissionRow).toBeVisible();
      await expect(paidCommissionRow).toContainText("paid");

      await openDashboard(page);
      expect(await cardPendingCount()).toBe(baselinePending);

      // Pay from the Manager Commissions page via /commission/paid too.
      projectB = await createFixture("ZZZ Commission Page Pay Project", "1450");
      await page.goto("/admin/manager-commissions?q=ZZZ+Commission+Page+Pay+Project");
      await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
      const pageRow = page
        .locator(".admin-panel .overflow-auto > table.table > tbody > tr", { hasText: "ZZZ Commission Page Pay Project" })
        .first();
      await expect(pageRow).toContainText("pending");
      page.once("dialog", (dialog) => dialog.accept());
      await Promise.all([
        page.waitForNavigation({ waitUntil: "networkidle" }),
        pageRow.locator(".js-pay-project").click(),
      ]);
      const paidOnPage = page
        .locator(".admin-panel .overflow-auto > table.table > tbody > tr", { hasText: "ZZZ Commission Page Pay Project" })
        .first();
      await expect(paidOnPage).toBeVisible();
      await expect(paidOnPage).toContainText("paid");

      await page.goto("/admin/manager-commissions?q=ZZZ+Commission+Page+Pay+Project&status=paid");
      await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
      const paidPageRow = page
        .locator(".admin-panel .overflow-auto > table.table > tbody > tr", { hasText: "ZZZ Commission Page Pay Project" })
        .first();
      await expect(paidPageRow).toBeVisible();
      await expect(paidPageRow).toContainText("paid");

      await openDashboard(page);
      expect(await cardPendingCount()).toBe(baselinePending);
    } finally {
      await page.evaluate(async (ids) => {
        for (const id of ids) {
          if (id) await fetch(`/admin/projects/${id}/delete`, { method: "POST" });
        }
      }, [projectA, projectB]);
    }
  });

  test("Analytics Manager Commission card reduces Total Profit by paid commission on completed projects", async ({ page }) => {
    await login(page, OWNER);
    const analyticsValue = async (label) => {
      const card = page.locator("article.admin-metric", { has: page.locator("p", { hasText: label }) }).first();
      await expect(card).toBeVisible();
      const text = (await card.locator("h2").innerText()).trim();
      return Number(text.replace(/[^0-9.-]/g, ""));
    };

    await page.goto("/admin/analytics");
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
    const baseRevenue = await analyticsValue("Client Revenue");
    const baseEditorCost = await analyticsValue("Editor Cost");
    const baseManagerCommission = await analyticsValue("Manager Commission");
    const baseProfit = await analyticsValue("Total Profit");
    expect(baseProfit).toBeCloseTo(baseRevenue - baseEditorCost - baseManagerCommission, 2);
    expect(await analyticsValue("Manager Lead Projects")).toBeGreaterThan(0);

    await page.goto("/admin/projects/new");
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
    const managerValue = await page
      .locator("#supervisor option")
      .filter({ hasText: "Test Admin" })
      .getAttribute("value");
    const editorValue = await page
      .locator("#assignedEditor option")
      .filter({ hasText: "Test Editor" })
      .getAttribute("value");
    expect(managerValue).toBeTruthy();
    expect(editorValue).toBeTruthy();

    const created = await page.evaluate(async ({ managerId, editorId }) => {
      const res = await fetch("/admin/projects", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          clientName: "Test Client Inc",
          projectName: "ZZZ Analytics Profit Project",
          projectFilesLink: "https://drive.google.com/analytics-profit",
          priority: "medium",
          supervisor: managerId,
          commissionRateType: "fixed",
          commissionRateValue: "600",
          assignedEditor: editorId,
          editorAmount: "1500",
          clientAmount: "5000",
        }).toString(),
      });
      const html = await res.text();
      const match = res.url.match(/\/admin\/projects\/([a-f0-9]{24})/) || html.match(/\/admin\/projects\/([a-f0-9]{24})/);
      return { status: res.status, id: match ? match[1] : null };
    }, { managerId: managerValue, editorId: editorValue });
    expect(created.status).toBe(200);
    expect(created.id).toBeTruthy();
    const projectId = created.id;

    try {
      const flow = await page.evaluate(async (id) => {
        const statuses = [];
        for (const toStatus of ["ongoing", "submitted", "completed"]) {
          const res = await fetch(`/admin/projects/${id}/transition`, {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({ toStatus }).toString(),
          });
          statuses.push(res.status);
        }
        const payRes = await fetch(`/admin/projects/${id}/commission/paid`, {
          method: "POST",
          headers: { accept: "application/json" },
        });
        return { statuses, payStatus: payRes.status };
      }, projectId);
      expect(flow.statuses).toEqual([200, 200, 200]);
      expect(flow.payStatus).toBe(200);

      await page.goto("/admin/analytics");
      await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
      const expectedRevenue = baseRevenue + 5000;
      const expectedEditorCost = baseEditorCost + 1500;
      const expectedManagerCommission = baseManagerCommission + 600;
      const expectedProfit = expectedRevenue - expectedEditorCost - expectedManagerCommission;
      expect(expectedProfit).toBeCloseTo(baseProfit + 2900, 2);

      expect(await analyticsValue("Client Revenue")).toBeCloseTo(expectedRevenue, 2);
      expect(await analyticsValue("Editor Cost")).toBeCloseTo(expectedEditorCost, 2);
      expect(await analyticsValue("Manager Commission")).toBeCloseTo(expectedManagerCommission, 2);
      expect(await analyticsValue("Total Profit")).toBeCloseTo(expectedProfit, 2);

      // Manager analytics must isolate owner financials while showing own-lead full financials.
      await page.context().clearCookies();
      await login(page, MANAGER);
      await page.goto("/admin/analytics");
      await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
      await expect(page.getByRole("heading", { name: "My Lead Projects" })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Owner Projects I Supervise" })).toBeVisible();

      const ownSection = page.locator('[data-analytics-section="manager-own-lead"]');
      await expect(ownSection).toContainText("₹13000.00");
      await expect(ownSection).toContainText("₹5500.00");
      await expect(ownSection).toContainText("₹0.00");
      await expect(ownSection).toContainText("₹7500.00");
      const supervisedSection = page.locator('[data-analytics-section="manager-supervised"]');
      await expect(supervisedSection).toContainText("₹1500.00");
      await expect(supervisedSection).toContainText("₹600.00");
      await expect(page.locator(".admin-main")).not.toContainText("₹5000.00");
      await expect(page.locator(".admin-main")).not.toContainText("₹2900.00");
      await expect(page.locator(".admin-main")).not.toContainText("Total Projects");

      // Manager dashboard: scoped cards only, no owner-wide financial cards.
      await page.goto("/admin");
      await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
      await expect(page.locator("article.admin-metric", { hasText: "My Lead Projects" })).toBeVisible();
      await expect(page.locator("article.admin-metric", { hasText: "Supervised Owner Projects" })).toBeVisible();
      await expect(page.locator("article.admin-metric", { hasText: "My Manager Commission" })).toContainText("₹600.00");
      await expect(page.locator("article.admin-metric", { hasText: "Client Revenue" })).toHaveCount(0);
      await expect(page.locator("article.admin-metric", { hasText: "Editor Costs" })).toHaveCount(0);
      await expect(page.locator("article.admin-metric", { hasText: "Earnings" })).toHaveCount(0);

      // Profits ledger is owner-only.
      await page.goto("/admin/profits");
      await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
      expect(page.url()).not.toContain("/admin/profits");
      await expect(page.getByRole("heading", { name: "Earnings Ledger" })).toHaveCount(0);
    } finally {
      await page.evaluate(async (id) => {
        await fetch(`/admin/projects/${id}/delete`, { method: "POST" });
      }, projectId);
    }
  });

  test("cleanup probe projects", async ({ page }) => {
    await login(page, OWNER);
    // Remove everything this file created so shared suites keep exact counts.
    for (let guard = 0; guard < 5; guard++) {
      await page.goto("/admin/projects?q=ZZZ+Probe");
      await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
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
    await waitForSoftNav(page);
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
    await waitForSoftNav(page);
    await page.screenshot({ path: "tests/qa-screenshots/owner-dashboard/command-overdue.png" });
    await page.goto("/admin/payment-status?list=editorPending");
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
    await page.screenshot({ path: "tests/qa-screenshots/owner-dashboard/command-payments.png" });
  });
});
