import { test, expect } from "@playwright/test";

const USERS = {
  owner: { email: "owner@test.com", password: "password123" },
  admin: { email: "admin@test.com", password: "password123" },
  editor: { email: "editor@test.com", password: "password123" },
  inactive: { email: "inactive@test.com", password: "password123" },
};

// The editor project list renders one tab at a time, so a card is located by
// opening the tab that holds the project's current status.
async function openEditorTabWithCard(page, projectName) {
  for (const tab of ["assigned", "ongoing", "completed"]) {
    await page.goto(`/editor/projects?tab=${tab}`);
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
    const card = page.locator(".project-card", { hasText: projectName }).first();
    if (await card.count()) return card;
  }
  return null;
}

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

test.describe("Authentication", () => {
  test("Login page loads", async ({ page }) => {
    await page.goto("/login");
    await expect(page).toHaveTitle(/Login/);
    await expect(page.locator("input[name=email]")).toBeVisible();
    await expect(page.locator("input[name=password]")).toBeVisible();
  });

  test("Signup page loads", async ({ page }) => {
    await page.goto("/signup");
    await expect(page).toHaveTitle(/Sign Up/);
  });

  test("Login with valid credentials", async ({ page }) => {
    await login(page, USERS.owner);
    expect(page.url()).toContain("/admin/workspace");
  });

  test("Login with wrong password shows error", async ({ page }) => {
    await page.goto("/login");
    await page.fill("input[name=email]", "owner@test.com");
    await page.fill("input[name=password]", "wrongpassword");
    await page.click("button.btn--full");
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
    await expect(page.locator(".flash--error")).toContainText("Invalid");
  });

  test("Inactive account rejected", async ({ page }) => {
    await page.goto("/login");
    await page.fill("input[name=email]", USERS.inactive.email);
    await page.fill("input[name=password]", USERS.inactive.password);
    await page.click("button.btn--full");
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
    await expect(page.locator(".flash--error")).toContainText("disabled");
  });

  test("Redirect unauthenticated to login", async ({ page }) => {
    await page.goto("/admin/projects");
    await expect(page).toHaveURL(/\/login/);
  });

  test("Logout clears session", async ({ page }) => {
    await login(page, USERS.admin);
    await page.evaluate(() => fetch("/logout", { method: "POST" }));
    await page.goto("/admin/workspace");
    await expect(page).toHaveURL(/\/login/);
  });

  test("Home redirects auth user", async ({ page }) => {
    await login(page, USERS.owner);
    await page.goto("/");
    expect(page.url()).toContain("/admin/workspace");
  });
});

test.describe("Sidebar Navigation", () => {
  test("Owner sidebar", async ({ page }) => {
    await login(page, USERS.owner);
    await page.goto("/admin/workspace");
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
    const text = await page.locator(".admin-sidebar").innerText();
    await expect(page.locator('.admin-sidebar__link[href="/admin/workspace"]')).toHaveCount(0);
    expect(text).toContain("Dashboard");
    expect(text).toContain("Projects");
    expect(text).toContain("Clients");
    expect(text).toContain("Earnings");
    expect(text).toContain("Analytics");
  });

  test("Admin sidebar", async ({ page }) => {
    await login(page, USERS.admin);
    await page.goto("/admin/workspace");
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
    const text = await page.locator(".admin-sidebar").innerText();
    expect(text).not.toContain("Earnings");
    expect(text).toContain("Analytics");
    expect(text).toContain("All Users");
  });
});

test.describe("Project Creation", () => {
  test("Create project as admin", async ({ page }) => {
    await login(page, USERS.admin);
    await page.goto("/admin/projects/new");
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
    await page.evaluate(() => {
      document.querySelector("input[name=projectName]").value = "PW Test Project";
      document.querySelector("input[name=clientName]").value = "PW Client";
      document.querySelector("input[name=projectFilesLink]").value = "https://drive.google.com/pw-files";
      document.querySelector("form.admin-form").submit();
    });
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
    await expect(page.locator(".flash--success")).toContainText("created");
    expect(page.url()).toContain("/admin/projects/");
  });

  test("Create project as owner with client amount", async ({ page }) => {
    await login(page, USERS.owner);
    await page.goto("/admin/projects/new");
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
    await page.evaluate(() => {
      document.querySelector("input[name=projectName]").value = "Owner PW Project";
      document.querySelector("input[name=clientName]").value = "Owner PW Client";
      document.querySelector("input[name=clientAmount]").value = "25000";
      document.querySelector("input[name=projectFilesLink]").value = "https://drive.google.com/owner-pw-files";
      document.querySelector("form.admin-form").submit();
    });
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
    await expect(page.locator(".flash--success")).toContainText("created");
  });

  test("Owner supervisor manager reveals commission fields, saves, and can switch to owner", async ({ page }) => {
    await login(page, USERS.owner);
    await page.goto("/admin/projects/new");
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);

    await expect(page.locator("#commissionGroup")).toBeHidden();
    const managerValue = await page
      .locator("#supervisor option")
      .filter({ hasText: "Test Admin" })
      .getAttribute("value");
    expect(managerValue).toBeTruthy();

    const editorValue = await page
      .locator("#assignedEditor option")
      .filter({ hasText: "Test Editor" })
      .getAttribute("value");
    expect(editorValue).toBeTruthy();

    await page.selectOption("#supervisor", managerValue);
    await expect(page.locator("#commissionGroup")).toBeVisible();
    await expect(page.locator("#commissionRateValue")).toBeVisible();
    await expect(page.locator("#editorSelectGroup")).toBeVisible();
    await expect(page.locator("#editorAmountGroup")).toBeVisible();

    await page.check('input[name="clientMode"][value="new"]');
    await page.fill("#clientName", "Supervisor UI Client");
    await page.fill("#projectName", "Supervisor UI Fixed Project");
    await page.fill("#projectFilesLink", "https://drive.google.com/supervisor-fixed");
    await page.selectOption("#assignedEditor", editorValue);
    await page.fill("#editorAmount", "300");
    await page.selectOption("#commissionRateType", "fixed");
    await page.fill("#commissionRateValue", "750");
    await Promise.all([
      page.waitForURL(/\/admin\/projects\/[a-f0-9]{24}$/),
      page.locator("form.admin-form button[type=submit]").click(),
    ]);
    await expect(page.locator(".flash--success")).toContainText("created");
    await expect(page.locator("body")).toContainText("Manager Commission");
    await expect(page.locator("body")).toContainText("Fixed amount — ₹750.00");
    await expect(page.locator("body")).toContainText("Test Admin");
    await expect(page.locator("body")).toContainText("Test Editor");
    await expect(page.locator("body")).toContainText("₹300.00");

    await page.goto(page.url() + "/edit");
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
    await expect(page.locator("#supervisor")).toHaveValue(managerValue);
    await expect(page.locator("#commissionGroup")).toBeVisible();
    await expect(page.locator("#commissionRateValue")).toHaveValue("750");
    await expect(page.locator("#editorSelectGroup")).toBeVisible();
    await expect(page.locator("#editorAmountGroup")).toBeVisible();
    await expect(page.locator("#assignedEditor")).toHaveValue(editorValue);
    await expect(page.locator("#editorAmount")).toHaveValue("300");

    await page.selectOption("#supervisor", "owner");
    await expect(page.locator("#commissionGroup")).toBeHidden();
    await expect(page.locator("#editorSelectGroup")).toBeVisible();
    await expect(page.locator("#editorAmountGroup")).toBeVisible();
    await page.fill("#editorAmount", "350");

    await Promise.all([
      page.waitForURL(/\/admin\/projects\/[a-f0-9]{24}$/),
      page.locator("form.admin-form button[type=submit]").click(),
    ]);
    await expect(page.locator(".flash--success")).toContainText("updated");
    await expect(page.locator("body")).toContainText("No Manager attributed");
    await expect(page.locator("body")).toContainText("Commission history");
    await expect(page.locator("body")).toContainText("₹350.00");
  });

  test("Owner supervises directly hides commission fields and saves", async ({ page }) => {
    await login(page, USERS.owner);
    await page.goto("/admin/projects/new");
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);

    await expect(page.locator("#supervisor")).toHaveValue("owner");
    await expect(page.locator("#commissionGroup")).toBeHidden();
    await expect(page.locator("#editorSelectGroup")).toBeVisible();
    await expect(page.locator("#editorAmountGroup")).toBeVisible();

    await page.check('input[name="clientMode"][value="new"]');
    await page.fill("#clientName", "Owner Supervises UI Client");
    await page.fill("#projectName", "Owner Supervises UI Project");
    await page.fill("#projectFilesLink", "https://drive.google.com/owner-supervises");
    await Promise.all([
      page.waitForURL(/\/admin\/projects\/[a-f0-9]{24}$/),
      page.locator("form.admin-form button[type=submit]").click(),
    ]);
    await expect(page.locator(".flash--success")).toContainText("created");
    await expect(page.locator("body")).toContainText("Owner → Editor");
    await expect(page.locator("body")).toContainText("No Manager attributed");
  });

  test("Project name required", async ({ page }) => {
    await login(page, USERS.admin);
    await page.goto("/admin/projects/new");
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
    await page.evaluate(() => {
      document.querySelector("input[name=clientName]").value = "RequiredTest Client";
      document.querySelector("form.admin-form").submit();
    });
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
    await expect(page.locator(".flash--error")).toContainText("required");
  });
});

test.describe("Projects List", () => {
  test("Projects page loads with filters", async ({ page }) => {
    await login(page, USERS.admin);
    await page.goto("/admin/projects");
    await expect(page.locator("body")).toContainText("Standard Project");
  });

  test("Filter unassigned", async ({ page }) => {
    await login(page, USERS.admin);
    await page.goto("/admin/projects?filter=unassigned");
    await expect(page).toHaveURL(/filter=unassigned/);
  });

  test("Filter active", async ({ page }) => {
    await login(page, USERS.admin);
    await page.goto("/admin/projects?filter=active");
    await expect(page).toHaveURL(/filter=active/);
  });

  test("Filter completed", async ({ page }) => {
    await login(page, USERS.admin);
    await page.goto("/admin/projects?filter=completed");
    await expect(page).toHaveURL(/filter=completed/);
  });
});

test.describe("Project Type", () => {
  test("New project form has Short/Long selector with Short preselected", async ({ page }) => {
    await login(page, USERS.admin);
    await page.goto("/admin/projects/new");
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
    const shortRadio = page.locator('input[name="type"][value="Short"]');
    const longRadio = page.locator('input[name="type"][value="Long"]');
    await expect(shortRadio).toBeVisible();
    await expect(longRadio).toBeVisible();
    await expect(shortRadio).toBeChecked();
    await expect(longRadio).not.toBeChecked();
  });

  test("Create project with Long type and persist to detail page", async ({ page }) => {
    await login(page, USERS.admin);
    await page.goto("/admin/projects/new");
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
    await page.evaluate(() => {
      document.querySelector("input[name=type][value=Long]").checked = true;
      document.querySelector("input[name=projectName]").value = "PW Long Type Project";
      document.querySelector("input[name=clientName]").value = "PW Long Type Client";
      document.querySelector("input[name=projectFilesLink]").value = "https://drive.google.com/long-type-files";
      document.querySelector("form.admin-form").submit();
    });
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
    await expect(page.locator(".flash--success")).toContainText("created");
    expect(page.url()).toContain("/admin/projects/");
    const typeMetric = page.locator(".admin-metric").filter({ has: page.locator("p", { hasText: "Type" }) });
    await expect(typeMetric).toContainText("Long");
  });

  test("Projects list shows Type column between Client and Editor", async ({ page }) => {
    await login(page, USERS.admin);
    await page.goto("/admin/projects");
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
    const headers = await page.locator("table thead th").allInnerTexts();
    const clientIdx = headers.indexOf("Client");
    const editorIdx = headers.indexOf("Editor");
    expect(headers).toContain("Type");
    expect(clientIdx).toBeGreaterThan(-1);
    expect(editorIdx).toBeGreaterThan(-1);
    expect(clientIdx + 1).toBe(headers.indexOf("Type"));
    expect(headers.indexOf("Type") + 1).toBe(editorIdx);
    const row = page.locator("tbody tr", { hasText: "Direct Assign Project" });
    await expect(row.locator(".tag", { hasText: "Long" })).toBeVisible();
  });

  test("Filter projects by Long type", async ({ page }) => {
    await login(page, USERS.admin);
    await page.goto("/admin/projects?type=Long");
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
    await expect(page.locator("tbody")).toContainText("Direct Assign Project");
    await expect(page.locator("tbody")).toContainText("Paid Project");
    await expect(page.locator("tbody")).not.toContainText("Standard Project");
  });

  test("Filter projects by Short type", async ({ page }) => {
    await login(page, USERS.admin);
    await page.goto("/admin/projects?type=Short");
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
    await expect(page.locator("tbody")).toContainText("Standard Project");
    await expect(page.locator("tbody")).not.toContainText("Direct Assign Project");
  });

  test("Legacy project without type displays as Short", async ({ page }) => {
    await login(page, USERS.admin);
    await page.goto("/admin/projects");
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
    const row = page.locator("tbody tr", { hasText: "Ongoing Project" });
    await expect(row.locator(".tag", { hasText: "Short" })).toBeVisible();
  });

  test("Editor can view project type (read-only)", async ({ page }) => {
    await login(page, USERS.editor);
    await page.goto("/editor/projects");
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
    const card = await openEditorTabWithCard(page, "Direct Assign Project");
    expect(card).not.toBeNull();
    await expect(card).toContainText("Long");
  });
});

test.describe("Project Drive Links", () => {
  test("Create form shows both link fields; projectFilesLink required on create", async ({ page }) => {
    await login(page, USERS.admin);
    await page.goto("/admin/projects/new");
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
    await expect(page.locator("#assetsFolderLink")).toBeVisible();
    await expect(page.locator("#projectFilesLink")).toBeVisible();
    await expect(page.locator("#assetsFolderLink")).not.toHaveAttribute("required");
    await expect(page.locator("#projectFilesLink")).toHaveAttribute("required", "");
  });

  test("Project Files Link is required at creation", async ({ page }) => {
    await login(page, USERS.admin);
    await page.goto("/admin/projects/new");
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
    await page.evaluate(() => {
      document.querySelector("input[name=projectName]").value = "PW Missing Files Link";
      document.querySelector("input[name=clientName]").value = "PW Missing Files Client";
      document.querySelector("form.admin-form").submit();
    });
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
    await expect(page.locator(".flash--error")).toContainText("Project Files Link is required.");
  });

  test("Create project with both links and persist to detail page", async ({ page }) => {
    await login(page, USERS.admin);
    await page.goto("/admin/projects/new");
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
    await page.evaluate(() => {
      document.querySelector("input[name=projectName]").value = "PW Links Project";
      document.querySelector("input[name=clientName]").value = "PW Links Client";
      document.querySelector("input[name=assetsFolderLink]").value = "https://drive.google.com/pw-assets";
      document.querySelector("input[name=projectFilesLink]").value = "https://drive.google.com/pw-project-files";
      document.querySelector("form.admin-form").submit();
    });
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
    await expect(page.locator(".flash--success")).toContainText("created");
    expect(page.url()).toContain("/admin/projects/");
    const row = page.locator(".admin-detail-grid");
    await expect(row).toContainText("Assets Folder Link");
    await expect(row).toContainText("https://drive.google.com/pw-assets");
    await expect(row).toContainText("Project Files Link");
    await expect(row).toContainText("https://drive.google.com/pw-project-files");
    await expect(row).not.toContainText("Not provided");
  });

  test("Edit form shows and updates both links", async ({ page }) => {
    await login(page, USERS.admin);
    await page.goto("/admin/projects");
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
    await page.locator("tbody tr", { hasText: "Standard Project" }).locator("a.admin-link").click();
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
    await page.locator('a[href$="/edit"]').click();
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
    await expect(page.locator("#assetsFolderLink")).toHaveValue("https://drive.google.com/standard");
    await expect(page.locator("#projectFilesLink")).toHaveValue("https://drive.google.com/standard-files");
    await page.fill("#assetsFolderLink", "https://drive.google.com/standard-assets-v2");
    await page.fill("#projectFilesLink", "https://drive.google.com/standard-files-v2");
    await page.click("form.admin-form button[type=submit]");
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
    await expect(page.locator(".flash--success")).toContainText("updated");
    const row = page.locator(".admin-detail-grid");
    await expect(row).toContainText("https://drive.google.com/standard-assets-v2");
    await expect(row).toContainText("https://drive.google.com/standard-files-v2");
  });

  test("Editor can view both links (read-only)", async ({ page }) => {
    await login(page, USERS.editor);
    await page.goto("/editor/projects");
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
    const card = await openEditorTabWithCard(page, "Direct Assign Project");
    expect(card).not.toBeNull();
    await card.locator("a").first().click();
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
    await expect(page.locator("body")).toContainText("Assets Folder Link");
    await expect(page.locator("body")).toContainText("https://drive.google.com/direct");
    await expect(page.locator("body")).toContainText("Project Files Link");
    await expect(page.locator("body")).toContainText("https://drive.google.com/direct-files");
  });
});

test.describe("Admin Views", () => {
  test("Workspace", async ({ page }) => {
    await login(page, USERS.admin);
    await page.goto("/admin/workspace");
    await expect(page.locator(".admin-page-head")).toContainText("Workspace");
  });

  test("Workspace chips filter by Project Type", async ({ page }) => {
    await login(page, USERS.admin);
    await page.goto("/admin/workspace");
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
    const row = page.locator('.type-chips-row[data-chips-for="my"]');
    await expect(row).toContainText("Project Type");

    const chips = row.locator(".type-chip");
    await expect(chips).toHaveCount(3);
    await expect(chips.nth(0)).toContainText("All");
    await expect(chips.nth(1)).toContainText("Short");
    await expect(chips.nth(2)).toContainText("Long");
    await expect(row).not.toContainText("Shorts");
    await expect(row).not.toContainText("Timeline");

    const allChipText = await chips.nth(0).innerText();
    const allCount = parseInt(allChipText.match(/\d+/)[0], 10);
    const totalCards = await page.locator('[data-tab-panel="my"] .project-card').count();
    expect(allCount).toBe(totalCards);

    // Chips now filter on the server, so the click navigates and the rendered
    // cards must be exactly the Long projects the chip advertises.
    const longCount = parseInt((await chips.nth(2).innerText()).match(/\d+/)[0], 10);
    await chips.nth(2).click();
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
    expect(page.url()).toContain("type=Long");
    await expect(page.locator('[data-tab-panel="my"] .project-card')).toHaveCount(longCount);

    await expect(page.locator('.type-chip', { hasText: /^Long/ })).toHaveClass(/is-active/);
    await page.locator('.type-chip', { hasText: /^All/ }).click();
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
    await expect(page.locator('[data-tab-panel="my"] .project-card')).toHaveCount(allCount);
  });

  test("Dashboard", async ({ page }) => {
    await login(page, USERS.admin);
    await page.goto("/admin");
    await expect(page).toHaveTitle(/Dashboard/);
  });

  test("Project detail", async ({ page }) => {
    await login(page, USERS.admin);
    await page.goto("/admin/projects");
    await page.locator("a[href*='/admin/projects/']").first().click();
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
    await expect(page.locator("h1")).toBeVisible();
  });

  test("Edit project page", async ({ page }) => {
    await login(page, USERS.admin);
    await page.goto("/admin/projects");
    const editLink = page.locator("a[href*='/edit']").first();
    if (await editLink.isVisible()) {
      await editLink.click();
      await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
      await expect(page.locator("h1")).toContainText(/Edit/);
    }
  });

  test("Edit project page loads with no console/page errors", async ({ page }) => {
    const errors = [];
    page.on("pageerror", (err) => errors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text());
    });
    await login(page, USERS.owner);
    await page.goto("/admin/projects");
    await waitForSoftNav(page);
    const projectLink = page.locator("a.admin-link[href^='/admin/projects/']").first();
    await expect(projectLink).toBeVisible();
    await projectLink.click();
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
    await page.locator("a.btn[href$='/edit']").click();
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
    await expect(page.locator("h1")).toContainText(/Edit/);
    await expect(page.locator("#clientComboInput")).toHaveCount(0);

    // Edit mode still binds the supervisor toggle and editor-select listener.
    const bindingsWork = await page.evaluate(() => {
      const supervisor = document.getElementById("supervisor");
      const commissionGroup = document.getElementById("commissionGroup");
      let toggleOk = false;
      if (supervisor && commissionGroup) {
        const managerOption = Array.from(supervisor.options).find((o) => o.value && o.value !== "owner");
        if (managerOption) {
          supervisor.value = managerOption.value;
          supervisor.dispatchEvent(new Event("change", { bubbles: true }));
          const shown = commissionGroup.style.display !== "none";
          supervisor.value = "owner";
          supervisor.dispatchEvent(new Event("change", { bubbles: true }));
          const hidden = commissionGroup.style.display === "none";
          toggleOk = shown && hidden;
        }
      }
      const editorSelect = document.getElementById("assignedEditor");
      const fieldInput = document.getElementById("projectField");
      let editorListenerOk = false;
      if (editorSelect && fieldInput) {
        const probe = document.createElement("option");
        probe.value = "__qa_probe__";
        probe.textContent = "QA Probe";
        probe.dataset.specialization = "Probe Specialization";
        editorSelect.appendChild(probe);
        fieldInput.value = "";
        editorSelect.value = "__qa_probe__";
        editorSelect.dispatchEvent(new Event("change", { bubbles: true }));
        editorListenerOk = fieldInput.value === "Probe Specialization";
      }
      return { toggleOk, editorListenerOk };
    });
    expect(bindingsWork).toEqual({ toggleOk: true, editorListenerOk: true });
    await page.waitForTimeout(150);
    expect(errors).toEqual([]);
  });

  test("Earnings page is not accessible to managers", async ({ page }) => {
    await login(page, USERS.admin);
    await page.goto("/admin/profits");
    await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
    expect(page.url()).not.toContain("/admin/profits");
    await expect(page.locator("h1")).not.toContainText("Earnings Ledger");
  });

  test("Clients page", async ({ page }) => {
    await login(page, USERS.admin);
    await page.goto("/admin/clients");
    await expect(page.locator("body")).toContainText("Test Client Inc");
  });

  test("Editors page", async ({ page }) => {
    await login(page, USERS.admin);
    await page.goto("/admin/editors");
    await expect(page.locator("body")).toContainText("Test Editor");
  });

  test("Analytics page", async ({ page }) => {
    await login(page, USERS.admin);
    await page.goto("/admin/analytics");
    await expect(page.locator("h1")).toContainText("Analytics");
  });

  test("Users page", async ({ page }) => {
    await login(page, USERS.admin);
    await page.goto("/admin/users");
    await expect(page).toHaveURL(/\/admin\/users/);
  });
});

test.describe("Owner Views", () => {
  test("Payment status page", async ({ page }) => {
    await login(page, USERS.owner);
    await page.goto("/admin/payment-status");
    await expect(page).toHaveURL(/\/admin\/payment-status/);
  });

  test("Analytics", async ({ page }) => {
    await login(page, USERS.owner);
    await page.goto("/admin/analytics");
    await expect(page.locator("h1")).toContainText("Analytics");
  });

  test("Earnings ledger", async ({ page }) => {
    await login(page, USERS.owner);
    await page.goto("/admin/profits");
    await expect(page).toHaveURL(/\/admin\/profits/);
    await expect(page.locator("h1")).toContainText("Earnings Ledger");
  });
});

test.describe("Editor Views", () => {
  test("Projects list", async ({ page }) => {
    await login(page, USERS.editor);
    await page.goto("/editor/projects");
    await expect(page).toHaveURL(/\/editor\/projects/);
  });

  test("Project detail", async ({ page }) => {
    await login(page, USERS.editor);
    await page.goto("/editor/projects");
    const link = page.locator("a[href*='/editor/projects/']").first();
    if (await link.isVisible()) {
      await link.click();
      await page.waitForLoadState("networkidle");
    await waitForSoftNav(page);
      await expect(page.locator("h1")).toBeVisible();
    }
  });

  test("Earnings", async ({ page }) => {
    await login(page, USERS.editor);
    await page.goto("/editor/earnings");
    await expect(page).toHaveURL(/\/editor\/earnings/);
  });

  test("Assets", async ({ page }) => {
    await login(page, USERS.editor);
    await page.goto("/editor/assets");
    await expect(page).toHaveURL(/\/editor\/assets/);
  });

  test("Profile", async ({ page }) => {
    await login(page, USERS.editor);
    await page.goto("/editor/profile");
    await expect(page.locator("body")).toContainText("UPI");
  });
});

test.describe("Permission Enforcement", () => {
  test("Editor blocked from admin", async ({ page }) => {
    await login(page, USERS.editor);
    await page.goto("/admin/projects", { waitUntil: "networkidle" });
    await expect(page).toHaveURL(/\/editor\/projects/);
    await expect(page.locator("h1")).toContainText("My Projects");
  });

  test("Editor blocked from workspace", async ({ page }) => {
    await login(page, USERS.editor);
    await page.goto("/admin/workspace", { waitUntil: "networkidle" });
    await expect(page).toHaveURL(/\/editor\/projects/);
  });
});

test.describe("API Endpoints", () => {
  test("Notifications API", async ({ page }) => {
    await login(page, USERS.admin);
    const res = await page.goto("/api/notifications");
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(body.notifications).toBeDefined();
  });

  test("Project counts API", async ({ page }) => {
    await login(page, USERS.admin);
    const res = await page.goto("/api/projects/counts");
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(body.total).toBeGreaterThanOrEqual(0);
  });

  test("Unread count API", async ({ page }) => {
    await login(page, USERS.admin);
    const res = await page.goto("/api/notifications/unread-count");
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(typeof body.count).toBe("number");
  });

  test("Search API", async ({ page }) => {
    await login(page, USERS.admin);
    const res = await page.goto("/api/search?q=Standard");
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(body.projects).toBeDefined();
  });

  test("Search requires 2+ chars", async ({ page }) => {
    await login(page, USERS.admin);
    const res = await page.goto("/api/search?q=a");
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(body.projects.length).toBe(0);
  });
});

test.describe("404 Handling", () => {
  test("Nonexistent route", async ({ page }) => {
    await page.goto("/nonexistent-route");
    expect(page.url()).toContain("/nonexistent-route");
  });
});

test.describe("Regression Fixes", () => {
  test("Edit page does not crash", async ({ page }) => {
    await login(page, USERS.admin);
    await page.goto("/admin/projects");
    const editLink = page.locator("a[href*='/edit']").first();
    if (await editLink.isVisible()) {
      const resp = await page.goto(await editLink.getAttribute("href"));
      expect(resp.status()).toBe(200);
      await expect(page.locator("h1")).toContainText(/Edit/);
    }
  });

  test("New project form renders", async ({ page }) => {
    await login(page, USERS.admin);
    const resp = await page.goto("/admin/projects/new");
    expect(resp.status()).toBe(200);
    await expect(page.locator("h1")).toContainText(/New Project/);
  });

  test("Editor profile has UPI field", async ({ page }) => {
    await login(page, USERS.editor);
    await page.goto("/editor/profile");
    await expect(page.locator("body")).toContainText("UPI");
  });
});
