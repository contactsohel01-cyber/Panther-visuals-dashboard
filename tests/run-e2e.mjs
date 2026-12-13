// Boots an in-memory MongoDB + the real app, then runs the requested Playwright
// specs against it. Playwright specs need a live server; this keeps the run
// self-contained and reproducible.
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import { spawn, spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import bcrypt from "bcryptjs";
import { seedTestData } from "./setup/seed.mjs";
import { User } from "../models/User.js";
import { Project } from "../models/Project.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const PORT = 7890;

const specs = process.argv.slice(2).filter((arg) => !arg.startsWith("-"));
const specArgs = specs.length ? specs : ["tests/e2e/panther-phases.spec.mjs"];

const mongod = await MongoMemoryServer.create();
const uri = mongod.getUri();
await mongoose.connect(uri);
await seedTestData();

// The original Playwright fixtures (tests/setup/seed-and-start.mjs) include an
// inactive account and the "standard" drive links the specs assert on. Keep
// this harness aligned with them instead of the newer, narrower seed.
await User.create({
  name: "Inactive Editor",
  email: "inactive@test.com",
  passwordHash: await bcrypt.hash("password123", 10),
  role: "editor",
  availability: "available",
  isActive: false,
});
await Project.updateOne(
  { projectName: "Test Standard Project" },
  {
    $set: {
      assetsFolderLink: "https://drive.google.com/standard",
      projectFilesLink: "https://drive.google.com/standard-files",
    },
  },
);
await mongoose.disconnect();

const child = spawn("node", ["server.js"], {
  cwd: ROOT,
  env: {
    ...process.env,
    MONGODB_URI: uri,
    PORT: String(PORT),
    SESSION_SECRET: "e2e-secret",
    BANK_DETAILS_KEY: "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff",
    NODE_ENV: "test",
  },
  stdio: ["ignore", "pipe", "pipe"],
});

await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error("server start timed out")), 30000);
  child.stdout.on("data", (data) => {
    const text = data.toString();
    process.stdout.write(text);
    if (text.includes("Server running on")) {
      clearTimeout(timer);
      resolve();
    }
  });
  child.stderr.on("data", (data) => process.stderr.write(data.toString()));
  child.on("exit", (code) => {
    clearTimeout(timer);
    reject(new Error(`server exited early with code ${code}`));
  });
});

const result = spawnSync(
  "npx",
  [
    "playwright",
    "test",
    "--config=config/playwright.config.mjs",
    ...specArgs,
    "--project=chromium",
    "--reporter=list",
  ],
  {
    cwd: ROOT,
    env: { ...process.env, BASE_URL: `http://localhost:${PORT}` },
    stdio: "inherit",
  },
);

child.kill("SIGTERM");
await new Promise((resolve) => {
  const timer = setTimeout(resolve, 5000);
  child.on("exit", () => {
    clearTimeout(timer);
    resolve();
  });
});
await mongod.stop();

process.exit(result.status ?? 1);
