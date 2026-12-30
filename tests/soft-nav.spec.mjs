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
  await page.click("button[type=submit]");
  await page.waitForLoadState("networkidle");
}

async function trackBoot(page, token) {
  await page.evaluate((value) => {
    window.__softNavBoot = value;
    window.__softNavEvents = 0;
    if (!window.__softNavListenerAdded) {
      window.__softNavListenerAdded = true;
      window.addEventListener("soft:nav", function () {
        window.__softNavEvents += 1;
      });
    }
  }, token);
}

async function bootValue(page) {
  return page.evaluate(() => window.__softNavBoot);
}

async function softEvents(page) {
  return page.evaluate(() => window.__softNavEvents || 0);
}

async function installSocketTracker(page) {
  await page.addInitScript(() => {
    const NativeWS = window.WebSocket;
    window.__wsCreated = 0;
    window.__wsOpened = 0;
    function WrappedWS(url, protocols) {
      const ws =
        protocols === undefined
          ? new NativeWS(url)
          : new NativeWS(url, protocols);
      window.__wsCreated += 1;
      ws.addEventListener("open", () => {
        window.__wsOpened += 1;
      });
      ws.addEventListener("close", () => {
        window.__wsOpened = Math.max(0, window.__wsOpened - 1);
      });
      return ws;
    }
    WrappedWS.prototype = NativeWS.prototype;
    Object.setPrototypeOf(WrappedWS, NativeWS);
    window.WebSocket = WrappedWS;
  });
}

test.describe("Soft navigation", () => {
  test("public/auth pages do not include soft-nav script or main-content target", async ({ page }) => {
    for (const route of ["/login", "/signup", "/"]) {
      await page.goto(route);
      await page.waitForLoadState("networkidle");
      await expect(page.locator('script[src="/js/soft-nav.js"]')).toHaveCount(0);
      await expect(page.locator("#main-content")).toHaveCount(0);
    }
  });

  test("owner soft-navigates dashboard to analytics without a full reload, updates content/active sidebar, theme, bell and socket stay alive", async ({ page }) => {
    await installSocketTracker(page);
    await login(page, USERS.owner);
    await page.goto("/admin");
    await page.waitForLoadState("networkidle");
    await expect(page.locator('script[src="/js/soft-nav.js"]')).toHaveCount(1);
    await trackBoot(page, "owner-boot");
    await expect.poll(() => page.evaluate(() => window.__wsCreated), { timeout: 10000 }).toBeGreaterThan(0);
    const wsCreatedBefore = await page.evaluate(() => window.__wsCreated);
    const wsOpenedBefore = await page.evaluate(() => window.__wsOpened);
    expect(wsOpenedBefore).toBeGreaterThan(0);

    await page.locator('.admin-sidebar__link[href="/admin/analytics"]').click();
    await page.waitForURL("**/admin/analytics");
    await expect(page.getByRole("heading", { name: "Analytics", level: 1 })).toBeVisible();
    expect(await bootValue(page)).toBe("owner-boot");
    expect(await softEvents(page)).toBeGreaterThan(0);
    await expect(page.locator('.admin-sidebar__link[href="/admin/analytics"]')).toHaveClass(/is-active/);
    await expect(page.locator('.admin-sidebar__link[href="/admin"]')).not.toHaveClass(/is-active/);

    // Theme toggle still works after the swap.
    const toggle = page.locator("[data-owner-theme-toggle]");
    await expect(toggle).toBeVisible();
    await toggle.click();
    await expect.poll(() => page.evaluate(() => document.body.getAttribute("data-owner-theme")), { timeout: 5000 }).toBe("dark");
    await toggle.click();
    await expect.poll(() => page.evaluate(() => document.body.getAttribute("data-owner-theme")), { timeout: 5000 }).toBe("light");

    // Notification bell opened after swap; Socket.IO connection was not re-created.
    await page.locator("[data-notif-bell]").click();
    await expect(page.locator("[data-notif-dropdown]")).toHaveClass(/is-visible/);
    await page.keyboard.press("Escape");
    await expect(page.locator("[data-notif-dropdown]")).not.toHaveClass(/is-visible/);
    expect(await page.evaluate(() => window.__wsCreated)).toBe(wsCreatedBefore);
    expect(await page.evaluate(() => window.__wsOpened)).toBeGreaterThanOrEqual(1);

    // Back/forward uses popstate soft swap and preserves the boot marker.
    await page.locator('.admin-sidebar__link[href="/admin/projects"]').click();
    await page.waitForURL("**/admin/projects");
    await expect(page.getByRole("heading", { name: "Projects", level: 1 })).toBeVisible();
    const eventsBeforeBack = await softEvents(page);
    await page.goBack();
    await expect(page).toHaveURL(/\/admin\/analytics$/);
    await expect(page.getByRole("heading", { name: "Analytics", level: 1 })).toBeVisible();
    expect(await bootValue(page)).toBe("owner-boot");
    await expect.poll(() => softEvents(page), { timeout: 5000 }).toBeGreaterThan(eventsBeforeBack);
    await page.goForward();
    await expect(page).toHaveURL(/\/admin\/projects$/);
    await expect(page.getByRole("heading", { name: "Projects", level: 1 })).toBeVisible();
    expect(await bootValue(page)).toBe("owner-boot");
  });

  test("manager soft-navigates with dark theme preserved and toggle still working", async ({ page }) => {
    await login(page, USERS.manager);
    await page.goto("/admin/workspace");
    await page.waitForLoadState("networkidle");
    await expect(page.locator("body")).toHaveClass(/layout-manager/);

    // Enable dark theme before the soft swap.
    const toggle = page.locator("[data-owner-theme-toggle]");
    await toggle.click();
    await expect.poll(() => page.evaluate(() => document.body.getAttribute("data-owner-theme")), { timeout: 5000 }).toBe("dark");
    await page.waitForTimeout(2300);

    await trackBoot(page, "manager-boot");
    await page.locator('.admin-sidebar__link[href="/admin/analytics"]').click();
    await page.waitForURL("**/admin/analytics");
    await expect(page.getByRole("heading", { name: "Analytics", level: 1 })).toBeVisible();
    expect(await bootValue(page)).toBe("manager-boot");
    expect(await softEvents(page)).toBeGreaterThan(0);
    expect(await page.evaluate(() => document.body.getAttribute("data-owner-theme"))).toBe("dark");
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe("rgb(15, 20, 29)");
    expect(await page.evaluate(() => getComputedStyle(document.querySelector(".admin-main .card")).backgroundColor)).toBe(
      "rgb(22, 28, 39)",
    );
    await expect(page.locator('.admin-sidebar__link[href="/admin/analytics"]')).toHaveClass(/is-active/);

    // Toggle still works after the swap.
    await page.locator("[data-owner-theme-toggle]").click();
    await expect.poll(() => page.evaluate(() => document.body.getAttribute("data-owner-theme")), { timeout: 5000 }).toBe("light");
    expect(await page.evaluate(() => localStorage.getItem("panther-owner-theme"))).toBe("light");
  });

  test("editor soft-navigates from project list to project detail and assets without a full reload", async ({ page }) => {
    await login(page, USERS.editor);
    await page.goto("/editor/projects");
    await page.waitForLoadState("networkidle");
    await expect(page.locator("#main-content")).toHaveCount(1);
    await trackBoot(page, "editor-boot");

    const detailLink = page.locator(".project-card__name a").first();
    await expect(detailLink).toBeVisible();
    const href = await detailLink.getAttribute("href");
    await detailLink.click();
    await page.waitForURL(`**${href}`);
    await expect(page.locator(".back-link")).toBeVisible();
    expect(await bootValue(page)).toBe("editor-boot");
    expect(await softEvents(page)).toBeGreaterThan(0);

    await page.locator('.editor-nav a[href="/editor/assets"]').click();
    await page.waitForURL("**/editor/assets");
    await expect(page.locator("body")).toContainText("Assets");
    expect(await bootValue(page)).toBe("editor-boot");
  });

  test("form POST still performs a full page reload", async ({ page }) => {
    await login(page, USERS.owner);
    await page.goto("/admin/projects/new");
    await page.waitForLoadState("networkidle");
    await page.evaluate(() => {
      window.__softNavBoot = "before-post";
    });
    await page.check('input[name="clientMode"][value="new"]');
    await page.fill("#clientName", "Soft Nav Post Client");
    await page.fill("#projectName", "Soft Nav Post Project");
    await page.fill("#projectFilesLink", "https://drive.google.com/soft-nav-post");
    await Promise.all([
      page.waitForURL(/\/admin\/projects\/[a-f0-9]{24}$/),
      page.locator("form.admin-form button[type=submit]").click(),
    ]);
    await expect(page.locator(".flash--success")).toContainText("created");
    // Fresh document after form POST: the marker set before submit is gone.
    expect(await bootValue(page)).toBeUndefined();
    const projectId = new URL(page.url()).pathname.split("/").pop();
    try {
      await page.evaluate(async (id) => {
        await fetch(`/admin/projects/${id}/delete`, { method: "POST" });
      }, projectId);
    } catch (err) {}
  });

  test("external, target=_blank and hash links bypass soft-nav; login/logout stay full reloads", async ({ page }) => {
    await login(page, USERS.owner);
    await page.goto("/admin");
    await page.waitForLoadState("networkidle");
    await trackBoot(page, "bypass-boot");

    const bypass = await page.evaluate(() => {
      const results = {};
      function check(anchorProps) {
        const a = document.createElement("a");
        Object.assign(a, anchorProps);
        document.body.appendChild(a);
        let preventedBySoftNav = null;
        function inspect(e) {
          preventedBySoftNav = e.defaultPrevented;
          e.preventDefault();
          document.removeEventListener("click", inspect);
        }
        document.addEventListener("click", inspect);
        a.click();
        a.remove();
        return preventedBySoftNav;
      }
      results.external = check({ href: "https://example.com/", textContent: "external" });
      results.blank = check({ href: "/admin/analytics", target: "_blank", textContent: "blank" });
      results.hash = check({ href: "#main-content", textContent: "hash" });
      results.mailto = check({ href: "mailto:test@example.com", textContent: "mail" });
      return results;
    });
    expect(bypass).toEqual({ external: false, blank: false, hash: false, mailto: false });
    expect(await bootValue(page)).toBe("bypass-boot");
    expect(await softEvents(page)).toBe(0);

    // Logout form POST is a full document navigation to the public home page.
    await page.evaluate(() => {
      window.__logoutBoot = "before-logout";
    });
    await Promise.all([
      page.waitForURL((url) => url.pathname === "/"),
      page.locator('form[action="/logout"] button').click(),
    ]);
    expect(await page.evaluate(() => window.__logoutBoot)).toBeUndefined();
    await expect(page.locator('script[src="/js/soft-nav.js"]')).toHaveCount(0);

    // Login POST is also a full document navigation.
    await page.goto("/login");
    await page.evaluate(() => {
      window.__loginBoot = "before-login";
    });
    await page.fill("input[name=email]", USERS.owner.email);
    await page.fill("input[name=password]", USERS.owner.password);
    await Promise.all([
      page.waitForURL((url) => !url.pathname.startsWith("/login")),
      page.click("button[type=submit]"),
    ]);
    expect(await page.evaluate(() => window.__loginBoot)).toBeUndefined();
    await expect(page.locator('script[src="/js/soft-nav.js"]')).toHaveCount(1);
  });
});
