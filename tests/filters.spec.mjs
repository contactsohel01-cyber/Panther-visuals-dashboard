// Regression coverage for the server-side filtering and pagination that replaced
// the client-side filtering of admin lists. Every assertion checks the rendered
// result set, not an internal implementation detail.
import { test, expect } from "@playwright/test";

const USERS = {
  owner: { email: "owner@test.com", password: "password123" },
  admin: { email: "admin@test.com", password: "password123" },
  editor: { email: "editor@test.com", password: "password123" },
};

async function login(page, user) {
  await page.goto("/login");
  await page.waitForSelector("input[name=email]", { timeout: 5000 });
  await page.fill("input[name=email]", user.email);
  await page.fill("input[name=password]", user.password);
  await page.click("button.btn--full");
  await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
}


async function waitForSoftNav(page) {
  await page.waitForFunction(
    () => !document.documentElement.classList.contains("soft-nav-pending"),
    { timeout: 15000 },
  );
}

test.describe("Admin project list filtering", () => {
  test("search narrows the table on the server", async ({ page }) => {
    await login(page, USERS.admin);
    await page.goto("/admin/projects?q=Direct");
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);

    const rows = page.locator("tbody tr");
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText("Direct Assign Project");
  });

  test("filter and type query parameters survive in the form and the pager", async ({ page }) => {
    await login(page, USERS.admin);
    await page.goto("/admin/projects?filter=active&type=Long");
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);

    await expect(page.locator("select[name=filter]")).toHaveValue("active");
    await expect(page.locator("select[name=type]")).toHaveValue("Long");
    const pager = page.locator(".pager");
    if (await pager.count()) {
      await expect(pager.locator("a[rel=next]")).toHaveAttribute("href", /filter=active/);
    }
  });
});

test.describe("Workspace filtering", () => {
  test("priority filter only renders matching cards", async ({ page }) => {
    await login(page, USERS.admin);
    await page.goto("/admin/workspace?tab=my&priority=urgent");
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);

    const cards = page.locator('[data-tab-panel="my"] .project-card');
    const count = await cards.count();
    expect(count).toBeGreaterThan(0);
    for (let i = 0; i < count; i++) {
      await expect(cards.nth(i)).toHaveAttribute("data-priority", "urgent");
    }
  });

  test("tabs are links that keep the active filters", async ({ page }) => {
    await login(page, USERS.admin);
    await page.goto("/admin/workspace?tab=my&priority=urgent");
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);

    await page.locator(".editor-tab", { hasText: "Ongoing" }).click();
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
    expect(page.url()).toContain("tab=ongoing");
    expect(page.url()).toContain("priority=urgent");
    await expect(page.locator('[data-tab-panel="ongoing"]')).toBeVisible();
    await expect(page.locator('[data-tab-panel="my"]')).toHaveCount(0);
  });

  test("editor filter isolates unassigned work", async ({ page }) => {
    await login(page, USERS.admin);
    await page.goto("/admin/workspace?tab=my&editor=unassigned");
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);

    const cards = page.locator('[data-tab-panel="my"] .project-card');
    const count = await cards.count();
    expect(count).toBeGreaterThan(0);
    for (let i = 0; i < count; i++) {
      await expect(cards.nth(i)).toContainText("Unassigned");
    }
  });
});

test.describe("Payment status lists", () => {
  test("each tab shows its own list and counts", async ({ page }) => {
    await login(page, USERS.owner);
    await page.goto("/admin/payment-status");
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);

    // Four metric cards are always rendered; the per-list tabs appear once at
    // least one completed project is assigned to an owner or an editor.
    await expect(page.locator(".admin-metric")).toHaveCount(4);

    const tabs = page.locator(".editor-tab");
    const tabCount = await tabs.count();
    if (tabCount === 0) {
      await expect(page.locator("body")).toContainText("No completed projects yet");
      test.info().annotations.push({ type: "note", description: "seed has no owner-assigned completed projects" });
      return;
    }

    expect(tabCount).toBe(4);
    for (const label of ["Manager — Paid", "Editor — Pending", "Editor — Paid"]) {
      await page.locator(".editor-tab", { hasText: label }).click();
      await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
      await expect(page.locator("h2.h2").first()).toContainText(label);
    }
  });
});

test.describe("Editor project tabs", () => {
  test("only the requested tab is rendered and it is addressable", async ({ page }) => {
    await login(page, USERS.editor);
    await page.goto("/editor/projects?tab=completed");
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);

    await expect(page.locator('[data-tab-panel="completed"]')).toHaveCount(1);
    await expect(page.locator('[data-tab-panel="assigned"]')).toHaveCount(0);
    await expect(page.locator(".editor-tab.is-active")).toContainText("Completed");
  });
});

test.describe("Earnings ledger filtering", () => {
  test("search narrows the ledger on the server", async ({ page }) => {
    await login(page, USERS.owner);
    await page.goto("/admin/profits?q=Paid");
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);

    const rows = page.locator("#ledgerTable tbody tr");
    const count = await rows.count();
    expect(count).toBeGreaterThan(0);
    for (let i = 0; i < count; i++) {
      await expect(rows.nth(i)).toContainText("Paid Project");
    }
  });
});
