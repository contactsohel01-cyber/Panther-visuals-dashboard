import { test, expect } from "@playwright/test";

async function login(page, email, password = "password123") {
  await page.goto("/login");
  await page.fill('input[name="email"]', email);
  await page.fill('input[name="password"]', password);
  await Promise.all([
    page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 20000 }),
    page.click('button[type="submit"]'),
  ]);
}

test("Owner manages Managers through the UI", async ({ page }) => {
  page.on("dialog", (dialog) => dialog.accept());
  await login(page, "owner@test.com");

  await page.goto("/admin/managers");
  await expect(page.getByRole("heading", { name: "Managers", level: 1 })).toBeVisible();

  await page.goto("/admin/managers/new");
  await page.fill("#name", "UI Manager");
  await page.fill("#email", "uimanager@test.com");
  await page.fill("#password", "password123");
  await Promise.all([
    page.waitForURL("**/admin/managers", { timeout: 20000 }),
    page.locator(".admin-form button[type=submit]").click(),
  ]);

  const row = page.locator("tr", { hasText: "UI Manager" });
  await expect(row).toBeVisible();
  await row.getByRole("button", { name: "Deactivate" }).click();
  await expect(row.getByText("Deactivated")).toBeVisible();
});

test("Owner sees the consolidated financial dashboard", async ({ page }) => {
  await login(page, "owner@test.com");
  await page.goto("/admin/financial-dashboard");

  await expect(page.getByRole("heading", { name: "Financial Dashboard", level: 1 })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Editor Payments — By Editor" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Manager Commissions" })).toBeVisible();
  await expect(page.getByText("Editor Outstanding")).toBeVisible();
});

test("Manager cannot open Manager management or the global financial dashboard", async ({ page }) => {
  await login(page, "admin@test.com");

  await page.goto("/admin/managers");
  await page.waitForLoadState("domcontentloaded");
  await expect(page).not.toHaveURL(/\/admin\/managers/);
  await expect(page.getByRole("heading", { name: "Managers", level: 1 })).toHaveCount(0);

  await page.goto("/admin/financial-dashboard");
  await page.waitForLoadState("domcontentloaded");
  await expect(page).not.toHaveURL(/\/admin\/financial-dashboard/);
  await expect(page.getByRole("heading", { name: "Financial Dashboard", level: 1 })).toHaveCount(0);
});

test("Socket.IO rejects anonymous connections and accepts authenticated ones", async ({ page }) => {
  await page.goto("/login");
  await page.addScriptTag({ url: "/socket.io/socket.io.js" });
  const anonymous = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const socket = window.io({ transports: ["websocket"], reconnection: false, timeout: 5000 });
        const timer = setTimeout(() => resolve("timeout"), 7000);
        socket.on("disconnect", (reason) => {
          clearTimeout(timer);
          resolve("disconnect:" + reason);
        });
        socket.on("connect_error", (err) => {
          clearTimeout(timer);
          resolve("connect_error:" + err.message);
        });
      }),
  );
  expect(anonymous).toMatch(/disconnect|connect_error/);

  await login(page, "editor@test.com");
  await page.goto("/editor/projects");
  const authenticated = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const socket = window.io({ transports: ["websocket"], reconnection: false });
        const timer = setTimeout(() => {
          socket.disconnect();
          resolve("timeout");
        }, 5000);
        socket.on("connect", () => {
          // A client-supplied privileged room join must not matter.
          socket.emit("role:join", "owner");
          setTimeout(() => {
            clearTimeout(timer);
            resolve(socket.connected ? "connected" : "disconnected");
            socket.disconnect();
          }, 500);
        });
        socket.on("disconnect", (reason) => {
          clearTimeout(timer);
          resolve("disconnect:" + reason);
        });
      }),
  );
  expect(authenticated).toBe("connected");
});

test("Editor saves bank details and only sees a masked account number", async ({ page }) => {
  await login(page, "editor@test.com");
  await page.goto("/editor/profile");

  await page.fill("#accountNumber", "987654321012");
  await page.fill("#accountHolderName", "Test Editor");
  await page.fill("#ifscCode", "HDFC0001234");
  await page.fill("#bankName", "HDFC Bank");
  await page.fill("#mobileNumber", "9876543210");
  await page.locator("#profile-form button[type=submit]").click();

  await expect(page.locator("#profile-form")).toContainText("•••• •••• 1012", { timeout: 15000 });
  const html = await page.content();
  expect(html).not.toContain("987654321012");
  await expect(page.locator('input[name="upiId"]')).toHaveValue("editor@upi");
});
