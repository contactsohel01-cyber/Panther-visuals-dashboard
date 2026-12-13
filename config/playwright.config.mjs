import { defineConfig } from "@playwright/test";

export default defineConfig({
  // Paths resolve from this file's folder (config/), not the project root.
  testDir: "../tests",
  timeout: 60000,
  expect: { timeout: 15000 },
  fullyParallel: false,
  workers: 1,
  reporter: [["html", { outputFolder: "../tests/playwright-report" }], ["list"]],
  use: {
    baseURL: "http://localhost:7890",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: { browserName: "chromium", launchOptions: { args: ["--no-sandbox"] } },
    },
  ],
});
