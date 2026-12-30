// Owner-only Dark/Light mode: persistence, 2s transition, liquid toggle,
// reduced-motion, role isolation, and regression coverage.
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

async function theme(page) {
  return page.evaluate(() => document.body.getAttribute("data-owner-theme"));
}

async function storedTheme(page) {
  return page.evaluate(() => {
    try {
      return window.localStorage.getItem("panther-owner-theme");
    } catch (err) {
      return null;
    }
  });
}

test.describe("Owner theme toggle", () => {
  test("first visit defaults to light with correct toggle state", async ({ page }) => {
    await login(page, OWNER);
    await page.goto("/admin");
    await page.waitForLoadState("networkidle");
    expect(await theme(page)).toBe("light");
    const toggle = page.locator("[data-owner-theme-toggle]");
    await expect(toggle).toBeVisible();
    await expect(page.locator('.admin-metric__link[href="/admin/payment-status?list=jrAdminPending&page=1"]')).toBeVisible();
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await expect(toggle).toHaveAttribute("aria-label", "Switch to dark mode");
    expect(await storedTheme(page)).toBeNull();
  });

  test("toggle switches to dark and back with persisted state", async ({ page }) => {
    await login(page, OWNER);
    await page.goto("/admin");
    await page.waitForLoadState("networkidle");
    const toggle = page.locator("[data-owner-theme-toggle]");
    await toggle.click();
    await expect.poll(() => theme(page), { timeout: 5000 }).toBe("dark");
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await expect(toggle).toHaveAttribute("aria-label", "Switch to light mode");
    expect(await storedTheme(page)).toBe("dark");
    await toggle.click();
    await expect.poll(() => theme(page), { timeout: 5000 }).toBe("light");
    expect(await storedTheme(page)).toBe("light");
  });

  test("theme persists across reload and Owner pages", async ({ page }) => {
    await login(page, OWNER);
    await page.goto("/admin");
    await page.waitForLoadState("networkidle");
    await page.locator("[data-owner-theme-toggle]").click();
    await expect.poll(() => theme(page), { timeout: 5000 }).toBe("dark");
    await page.reload();
    await page.waitForLoadState("networkidle");
    expect(await theme(page)).toBe("dark");
    await expect(page.locator("[data-owner-theme-toggle]")).toHaveAttribute("aria-pressed", "true");
    await page.goto("/admin/workspace?tab=my");
    await page.waitForLoadState("networkidle");
    expect(await theme(page)).toBe("dark");
    // Stored dark must not animate in on load.
    expect(await page.evaluate(() => document.body.classList.contains("owner-theme-transition"))).toBe(false);
  });

  test("saved dark theme renders dark from the first paint (no light flash)", async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem("panther-owner-theme", "dark");
    });
    await login(page, OWNER);
    await page.goto("/admin");
    // Earliest observable moment: the bootstrap runs synchronously before
    // first paint, so the computed background is already the dark surface.
    const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(bg).toBe("rgb(15, 20, 29)");
    expect(await theme(page)).toBe("dark");
    await page.waitForLoadState("networkidle");
  });

  test("transition is configured for approximately two seconds", async ({ page }) => {
    await login(page, OWNER);
    await page.goto("/admin");
    await page.waitForLoadState("networkidle");
    await page.locator("[data-owner-theme-toggle]").click();
    // While the transition class is present, themed surfaces ease over ~2s
    // (one entry per transitioned property).
    const durations = await page.evaluate(() => {
      const card = document.querySelector(".admin-metric");
      return card ? getComputedStyle(card).transitionDuration.split(",").map((s) => s.trim()) : [];
    });
    expect(durations.length).toBeGreaterThan(0);
    for (const entry of durations) expect(entry).toBe("2s");
    await expect
      .poll(() => page.evaluate(() => document.body.classList.contains("owner-theme-transition")), { timeout: 8000 })
      .toBe(false);
  });

  test("rapid toggles never leave an inconsistent state", async ({ page }) => {
    await login(page, OWNER);
    await page.goto("/admin");
    await page.waitForLoadState("networkidle");
    const toggle = page.locator("[data-owner-theme-toggle]");
    for (let i = 0; i < 5; i++) await toggle.click();
    await page.waitForTimeout(2400);
    const [attr, pressed, stored] = await page.evaluate(() => [
      document.body.getAttribute("data-owner-theme"),
      document.querySelector("[data-owner-theme-toggle]").getAttribute("aria-pressed"),
      (() => { try { return window.localStorage.getItem("panther-owner-theme"); } catch (e) { return null; } })(),
    ]);
    expect(["light", "dark"]).toContain(attr);
    expect(pressed).toBe(attr === "dark" ? "true" : "false");
    expect(stored).toBe(attr);
    expect(await page.evaluate(() => document.body.classList.contains("owner-theme-transition"))).toBe(false);
  });

  test("no layout shift or overflow from the toggle or theme", async ({ page }) => {
    await login(page, OWNER);
    await page.goto("/admin");
    await page.waitForLoadState("networkidle");
    const toggleBox = await page.locator("[data-owner-theme-toggle]").boundingBox();
    const bellBox = await page.locator("[data-notif-bell]").boundingBox();
    expect(toggleBox).not.toBeNull();
    // Toggle sits in the navbar row without overlapping the bell.
    expect(Math.abs(toggleBox.y - bellBox.y)).toBeLessThan(12);
    expect(toggleBox.x > bellBox.x + bellBox.width || bellBox.x > toggleBox.x + toggleBox.width).toBe(true);
    const before = await page.evaluate(() => ({
      sidebar: document.querySelector(".admin-sidebar").getBoundingClientRect().toJSON(),
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    }));
    await page.locator("[data-owner-theme-toggle]").click();
    await expect.poll(() => theme(page), { timeout: 5000 }).toBe("dark");
    await page.waitForTimeout(2300);
    const after = await page.evaluate(() => ({
      sidebar: document.querySelector(".admin-sidebar").getBoundingClientRect().toJSON(),
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    }));
    expect(after.overflow).toBeLessThanOrEqual(1);
    expect(after.sidebar.x).toBe(before.sidebar.x);
    expect(after.sidebar.y).toBe(before.sidebar.y);
    expect(after.sidebar.width).toBe(before.sidebar.width);
  });

  test("reduced motion short-circuits the transition", async ({ browser }) => {
    const ctx = await browser.newContext({ reducedMotion: "reduce" });
    const page = await ctx.newPage();
    await login(page, OWNER);
    await page.goto("/admin");
    await page.waitForLoadState("networkidle");
    await page.locator("[data-owner-theme-toggle]").click();
    await expect.poll(() => theme(page), { timeout: 5000 }).toBe("dark");
    const duration = await page.evaluate(() => {
      const card = document.querySelector(".admin-metric");
      return card ? getComputedStyle(card).transitionDuration : "";
    });
    // Near-zero: the theme still switches, without the 2s cross-fade.
    expect(duration).not.toBe("2s");
    await ctx.close();
  });

  test("toggle is exposed to Owner and Manager only; editor and public are untouched", async ({ page }) => {
    await login(page, MANAGER);
    await page.goto("/admin");
    await page.waitForLoadState("networkidle");
    await expect(page.locator("[data-owner-theme-toggle]")).toBeVisible();
    await expect(page.locator("body.layout-owner")).toHaveCount(0);
    await expect(page.locator("body.layout-manager")).toHaveCount(1);
    expect(await page.evaluate(() => document.body.getAttribute("data-owner-theme"))).toBe("light");

    await login(page, EDITOR);
    await page.goto("/editor/projects");
    await page.waitForLoadState("networkidle");
    await expect(page.locator("[data-owner-theme-toggle]")).toHaveCount(0);
    expect(await page.evaluate(() => document.body.getAttribute("data-owner-theme"))).toBe("light");

    await page.goto("/login");
    await expect(page.locator("[data-owner-theme-toggle]")).toHaveCount(0);
  });

  test("manager toggle switches theme, persists across reload and manager pages, and keeps sidebar dark navy", async ({ page }) => {
    await login(page, MANAGER);
    await page.goto("/admin");
    await page.waitForLoadState("networkidle");
    expect(await theme(page)).toBe("light");
    await expect(page.locator("body")).toHaveClass(/layout-manager/);
    const toggle = page.locator("[data-owner-theme-toggle]");
    await expect(toggle).toBeVisible();
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await expect(toggle).toHaveAttribute("aria-label", "Switch to dark mode");

    const light = await page.evaluate(() => ({
      card: getComputedStyle(document.querySelector(".admin-main .card")).backgroundColor,
      sidebar: getComputedStyle(document.querySelector(".admin-sidebar")).backgroundColor,
      topbar: getComputedStyle(document.querySelector(".page-content > .topbar")).backgroundColor,
    }));
    expect(light.card).toBe("rgb(255, 255, 255)");
    expect(light.sidebar).toBe("rgb(17, 24, 39)");

    await toggle.click();
    await expect.poll(() => theme(page), { timeout: 5000 }).toBe("dark");
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await expect(toggle).toHaveAttribute("aria-label", "Switch to light mode");
    expect(await storedTheme(page)).toBe("dark");

    await expect
      .poll(() => page.evaluate(() => getComputedStyle(document.body).backgroundColor), { timeout: 5000 })
      .toBe("rgb(15, 20, 29)");
    await expect
      .poll(() => page.evaluate(() => getComputedStyle(document.querySelector(".admin-main .card")).backgroundColor), { timeout: 5000 })
      .toBe("rgb(22, 28, 39)");
    await expect
      .poll(() => page.evaluate(() => getComputedStyle(document.querySelector(".page-content > .topbar")).backgroundColor), { timeout: 5000 })
      .toBe("rgb(11, 14, 21)");
    expect(await page.evaluate(() => getComputedStyle(document.querySelector(".admin-sidebar")).backgroundColor)).toBe(
      light.sidebar,
    );

    await page.reload();
    await page.waitForLoadState("networkidle");
    expect(await theme(page)).toBe("dark");
    await expect(page.locator("[data-owner-theme-toggle]")).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("body")).toHaveClass(/layout-manager/);
    expect(await page.evaluate(() => getComputedStyle(document.querySelector(".admin-main .card")).backgroundColor)).toBe(
      "rgb(22, 28, 39)",
    );

    await page.goto("/admin/analytics");
    await page.waitForLoadState("networkidle");
    expect(await theme(page)).toBe("dark");
    await expect(page.locator("[data-owner-theme-toggle]")).toBeVisible();
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe("rgb(15, 20, 29)");
    expect(await page.evaluate(() => getComputedStyle(document.querySelector(".admin-main .card")).backgroundColor)).toBe(
      "rgb(22, 28, 39)",
    );
    expect(await page.evaluate(() => getComputedStyle(document.querySelector(".admin-sidebar")).backgroundColor)).toBe(
      "rgb(17, 24, 39)",
    );

    await page.locator("[data-owner-theme-toggle]").click();
    await expect.poll(() => theme(page), { timeout: 5000 }).toBe("light");
    expect(await storedTheme(page)).toBe("light");
    await expect
      .poll(() => page.evaluate(() => getComputedStyle(document.querySelector(".admin-main .card")).backgroundColor), { timeout: 5000 })
      .toBe("rgb(255, 255, 255)");
  });

  test("saved dark theme renders dark from the first paint on manager pages (no light flash)", async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem("panther-owner-theme", "dark");
    });
    await login(page, MANAGER);
    await page.goto("/admin");
    const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(bg).toBe("rgb(15, 20, 29)");
    expect(await theme(page)).toBe("dark");
    await expect(page.locator("[data-owner-theme-toggle]")).toHaveAttribute("aria-pressed", "true");
    await page.waitForLoadState("networkidle");
  });

  test("shared theme key persists across manager and owner sessions", async ({ page }) => {
    await login(page, MANAGER);
    await page.goto("/admin");
    await page.waitForLoadState("networkidle");
    await page.locator("[data-owner-theme-toggle]").click();
    await expect.poll(() => theme(page), { timeout: 5000 }).toBe("dark");

    await page.context().clearCookies();
    await login(page, OWNER);
    await page.goto("/admin");
    await page.waitForLoadState("networkidle");
    expect(await theme(page)).toBe("dark");
    await expect(page.locator("[data-owner-theme-toggle]")).toHaveAttribute("aria-pressed", "true");
  });

  test("manager light mode keeps the existing light palette", async ({ page }) => {
    await login(page, MANAGER);
    await page.goto("/admin/workspace");
    await page.waitForLoadState("networkidle");
    expect(await theme(page)).toBe("light");
    const light = await page.evaluate(() => ({
      html: getComputedStyle(document.documentElement).backgroundColor,
      body: getComputedStyle(document.body).backgroundColor,
      card: getComputedStyle(document.querySelector(".admin-main .card")).backgroundColor,
      topbar: getComputedStyle(document.querySelector(".page-content > .topbar")).backgroundColor,
      input: getComputedStyle(document.querySelector("input, select")).backgroundColor,
      text: getComputedStyle(document.querySelector(".admin-main .card")).color,
      sidebar: getComputedStyle(document.querySelector(".admin-sidebar")).backgroundColor,
    }));
    expect(light.html).toBe("rgb(248, 250, 252)");
    expect(light.body).toBe("rgba(0, 0, 0, 0)");
    expect(light.card).toBe("rgb(255, 255, 255)");
    expect(light.topbar).toBe("rgba(255, 255, 255, 0.88)");
    expect(light.input).toBe("rgb(255, 255, 255)");
    expect(light.text).toBe("rgb(15, 23, 42)");
    expect(light.sidebar).toBe("rgb(17, 24, 39)");
  });

  test("manager dark computed styles match owner dark across admin pages", async ({ browser }) => {
    const ownerCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const managerCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    for (const ctx of [ownerCtx, managerCtx]) {
      await ctx.addInitScript(() => {
        try {
          window.localStorage.setItem("panther-owner-theme", "dark");
        } catch (err) {}
      });
    }
    const ownerPage = await ownerCtx.newPage();
    const managerPage = await managerCtx.newPage();
    await login(ownerPage, OWNER);
    await login(managerPage, MANAGER);

    await managerPage.goto("/admin/projects");
    await managerPage.waitForLoadState("networkidle");
    const showHref = await managerPage
      .locator("tbody tr", { hasText: "Completed Project" })
      .locator("a.admin-link")
      .first()
      .getAttribute("href");
    expect(showHref).toMatch(/^\/admin\/projects\/[a-f0-9]{24}$/);

    const routes = [
      "/admin",
      "/admin/workspace",
      "/admin/projects",
      showHref,
      "/admin/editors",
      "/admin/clients",
      "/admin/tutorials",
      "/admin/analytics",
      "/admin/payment-status",
      "/admin/users",
      "/admin/editor-payments",
    ];
    const selectors = [
      "body",
      ".page-content > .topbar",
      ".admin-shell",
      ".admin-main",
      ".admin-page-head h1",
      ".admin-main .card",
      ".admin-panel",
      ".admin-metric",
      ".muted",
      ".btn--outline",
      ".btn--ghost",
      "input",
      "select",
      "textarea",
      ".table",
      ".table th",
      ".table td",
      ".tag",
      ".editor-tab",
      ".editor-tabs",
      ".project-card",
      ".workload-card",
      ".pv-type-chip",
      ".admin-filter-bar",
      ".admin-detail-grid > div",
      ".form-help",
      ".pager",
      ".admin-toolbar",
    ];

    const stylesFor = async (page, route) => {
      await page.goto(route);
      await page.waitForLoadState("networkidle");
      await page.mouse.move(0, 0);
      return page.evaluate((sels) => {
        const out = {};
        for (const sel of sels) {
          const el = document.querySelector(sel);
          if (!el) continue;
          const cs = getComputedStyle(el);
          out[sel] = [cs.backgroundColor, cs.color, cs.borderTopColor, cs.borderBottomColor];
        }
        return out;
      }, selectors);
    };

    let compared = 0;
    try {
      for (const route of routes) {
        const ownerStyles = await stylesFor(ownerPage, route);
        const managerStyles = await stylesFor(managerPage, route);
        expect(await theme(managerPage)).toBe("dark");
        expect(await theme(ownerPage)).toBe("dark");
        const shared = Object.keys(managerStyles).filter((sel) => sel in ownerStyles);
        expect(shared.length, `${route} shared selectors`).toBeGreaterThan(0);
        for (const sel of shared) {
          expect(managerStyles[sel], `${route} ${sel}`).toEqual(ownerStyles[sel]);
          compared += 1;
        }
      }
      expect(compared).toBeGreaterThan(80);
    } finally {
      await ownerCtx.close();
      await managerCtx.close();
    }
  });

  test("manager dark covers hardcoded-light base classes with canonical dark tokens", async ({ page }) => {
    await login(page, MANAGER);
    await page.goto("/admin");
    await page.waitForLoadState("networkidle");
    await page.locator("[data-owner-theme-toggle]").click();
    await expect.poll(() => theme(page), { timeout: 5000 }).toBe("dark");
    await page.waitForTimeout(2300);

    await page.evaluate(() => {
      const wrap = document.createElement("div");
      wrap.id = "dark-class-fixture";
      wrap.innerHTML = `
        <code class="code">code</code>
        <span class="meta-badge meta-badge--low">low</span>
        <span class="meta-badge meta-badge--medium">medium</span>
        <span class="meta-badge meta-badge--high">high</span>
        <span class="meta-badge meta-badge--submitted">submitted</span>
        <span class="meta-badge meta-badge--completed">completed</span>
        <span class="meta-badge meta-badge--assigned">assigned</span>
        <div class="detail-row"><span class="detail-row__label">Label</span><span class="detail-row__value">Value</span></div>
        <table class="submission-table"><thead><tr><th>Head</th></tr></thead><tbody><tr><td>Cell</td></tr></tbody></table>
        <span class="project-header__meta-divider"></span>
        <div class="overdue-banner">overdue</div>
        <nav class="pager"><span class="muted pager__status">1 total</span></nav>
        <div class="admin-toolbar">toolbar</div>
        <div class="admin-filter-bar"><input value="x"><select><option>All</option></select></div>
        <div class="editor-tabs"><a class="editor-tab is-active">Active</a><span class="editor-tab-count">2</span></div>
        <article class="card project-card">project</article>
        <div class="card workload-card">workload</div>
        <div class="admin-detail-grid"><div>detail</div></div>
        <p class="form-help">help</p>
      `;
      document.querySelector(".admin-main").appendChild(wrap);
    });

    const styles = await page.evaluate(() => {
      const s = (sel) => getComputedStyle(document.querySelector(`#dark-class-fixture ${sel}`));
      return {
        html: getComputedStyle(document.documentElement).backgroundColor,
        codeBg: s(".code").backgroundColor,
        codeColor: s(".code").color,
        metaLowBg: s(".meta-badge--low").backgroundColor,
        metaLowColor: s(".meta-badge--low").color,
        metaMediumBg: s(".meta-badge--medium").backgroundColor,
        metaHighBg: s(".meta-badge--high").backgroundColor,
        metaSubmittedBg: s(".meta-badge--submitted").backgroundColor,
        metaCompletedBg: s(".meta-badge--completed").backgroundColor,
        metaAssignedBg: s(".meta-badge--assigned").backgroundColor,
        detailRowBg: s(".detail-row").backgroundColor,
        submissionThBg: s(".submission-table th").backgroundColor,
        dividerBg: s(".project-header__meta-divider").backgroundColor,
        overdueBg: s(".overdue-banner").backgroundColor,
        pagerColor: s(".pager__status").color,
        toolbarBg: s(".admin-toolbar").backgroundColor,
        filterInputBg: s(".admin-filter-bar input").backgroundColor,
        tabActiveColor: s(".editor-tab.is-active").color,
        tabCountBg: s(".editor-tab-count").backgroundColor,
        projectCardBg: s(".project-card").backgroundColor,
        workloadCardBg: s(".workload-card").backgroundColor,
        detailGridBg: s(".admin-detail-grid > div").backgroundColor,
        formHelpColor: s(".form-help").color,
      };
    });

    expect(styles.html).toBe("rgb(15, 20, 29)");
    expect(styles.codeBg).toBe("rgb(27, 35, 50)");
    expect(styles.codeColor).toBe("rgb(232, 234, 240)");
    expect(styles.metaLowBg).toBe("rgb(27, 35, 50)");
    expect(styles.metaLowColor).toBe("rgb(154, 163, 178)");
    expect(styles.metaMediumBg).toBe("rgba(245, 158, 11, 0.16)");
    expect(styles.metaHighBg).toBe("rgba(239, 68, 68, 0.14)");
    expect(styles.metaSubmittedBg).toBe("rgba(37, 99, 235, 0.22)");
    expect(styles.metaCompletedBg).toBe("rgba(34, 197, 94, 0.16)");
    expect(styles.metaAssignedBg).toBe("rgba(124, 58, 237, 0.24)");
    expect(styles.detailRowBg).toBe("rgb(15, 20, 29)");
    expect(styles.submissionThBg).toBe("rgb(15, 20, 29)");
    expect(styles.dividerBg).toBe("rgb(154, 163, 178)");
    expect(styles.overdueBg).toBe("rgba(239, 68, 68, 0.14)");
    expect(styles.pagerColor).toBe("rgb(154, 163, 178)");
    expect(styles.toolbarBg).toBe("rgb(22, 28, 39)");
    expect(styles.filterInputBg).toBe("rgb(22, 28, 39)");
    expect(styles.tabActiveColor).toBe("rgb(37, 99, 235)");
    expect(styles.tabCountBg).toBe("rgb(35, 45, 64)");
    expect(styles.projectCardBg).toBe("rgb(22, 28, 39)");
    expect(styles.workloadCardBg).toBe("rgb(22, 28, 39)");
    expect(styles.detailGridBg).toBe("rgb(22, 28, 39)");
    expect(styles.formHelpColor).toBe("rgb(154, 163, 178)");

    await page.hover("#dark-class-fixture .submission-table tbody tr");
    const hoverBg = await page.evaluate(
      () => getComputedStyle(document.querySelector("#dark-class-fixture .submission-table tbody tr")).backgroundColor,
    );
    expect(hoverBg).not.toBe("rgb(250, 251, 252)");
    expect(hoverBg).toMatch(/^rgba\(255, 255, 255, 0\.0(4|5)\d*\)$/);
  });

  test("Owner interactions keep working in both themes", async ({ page }) => {
    await login(page, OWNER);
    for (const want of ["dark", "light"]) {
      if ((await theme(page)) !== want) {
        await page.locator("[data-owner-theme-toggle]").click();
        await expect.poll(() => theme(page), { timeout: 5000 }).toBe(want);
      }
      await page.goto("/admin");
      await page.waitForLoadState("networkidle");
      // Dashboard command-centre link still navigates.
      await page.locator('article.admin-metric a.admin-metric__link[href="/admin/projects?filter=assigned"]').click();
      await page.waitForURL("**/admin/projects?filter=assigned");
      // Notification bell still opens; sidebar drawer toggle still present.
      await page.goto("/admin");
      await page.waitForLoadState("networkidle");
      await page.locator("[data-notif-bell]").click();
      await expect(page.locator("[data-notif-dropdown]")).toBeVisible();
      await page.keyboard.press("Escape");
    }
  });

  test("mobile drawer still works in dark mode", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await login(page, OWNER);
    await page.goto("/admin");
    await page.waitForLoadState("networkidle");
    // At phone widths the navbar collapses into its menu (same as the bell and
    // logout controls); open it first, then toggle.
    await page.locator("[data-nav-toggle]").click();
    await page.locator("[data-owner-theme-toggle]").click();
    await expect.poll(() => theme(page), { timeout: 5000 }).toBe("dark");
    await page.locator("[data-nav-toggle]").click();
    await page.locator("[data-sidebar-toggle]").click();
    await expect(page.locator("body")).toHaveClass(/is-sidebar-open/);
    await page.keyboard.press("Escape");
    await expect(page.locator("body")).not.toHaveClass(/is-sidebar-open/);
  });

  const shots = [
    [1920, 1080, "1920"],
    [1440, 900, "1440"],
    [1280, 800, "1280"],
    [1024, 768, "1024"],
    [768, 1024, "768"],
    [390, 844, "390"],
  ];
  for (const [w, h, tag] of shots) {
    test(`dashboard screenshots both themes at ${tag}`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: h });
      await login(page, OWNER);
      await page.goto("/admin");
      await page.waitForLoadState("networkidle");
      await page.waitForTimeout(300);
      await page.screenshot({ path: `tests/qa-screenshots/owner-theme/dashboard-${tag}-light.png` });
      if (w < 1024) {
        await page.locator("[data-nav-toggle]").click();
      }
      await page.locator("[data-owner-theme-toggle]").click();
      await expect.poll(() => theme(page), { timeout: 5000 }).toBe("dark");
      if (w < 1024) {
        await page.locator("[data-nav-toggle]").click();
      }
      await page.waitForTimeout(2300);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(1);
      await page.screenshot({ path: `tests/qa-screenshots/owner-theme/dashboard-${tag}-dark.png`, fullPage: w < 1440 });
    });
  }

  test("key Owner pages render cleanly in dark mode", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await login(page, OWNER);
    await page.goto("/admin");
    await page.waitForLoadState("networkidle");
    await page.locator("[data-owner-theme-toggle]").click();
    await expect.poll(() => theme(page), { timeout: 5000 }).toBe("dark");
    await page.waitForTimeout(2300);
    await expect(page.locator('.admin-metric__link[href="/admin/payment-status?list=jrAdminPending&page=1"]')).toBeVisible();
    for (const [route, tag] of [
      ["/admin/workspace?tab=my", "workspace"],
      ["/admin/projects", "projects"],
      ["/admin/editors", "editors"],
      ["/admin/financial-dashboard", "financials"],
      ["/admin/payment-status", "payments"],
      ["/admin/managers", "managers"],
      ["/admin/manager-commissions", "manager-commissions"],
      ["/admin/analytics", "analytics"],
    ]) {
      await page.goto(route);
      await page.waitForLoadState("networkidle");
      expect(await theme(page)).toBe("dark");
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(1);
      await page.screenshot({ path: `tests/qa-screenshots/owner-theme/${tag}-dark-1440.png` });
    }
  });
});
