// End-to-end backend integration test for the Panther phases.
// Starts an in-memory MongoDB, seeds deterministic fixtures, spawns the real
// Express app, and exercises the authorization/financial matrix over HTTP.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mongoose from "mongoose";
import bcrypt from "bcryptjs";
import { MongoMemoryServer } from "mongodb-memory-server";

import { User } from "../../models/User.js";
import { Project } from "../../models/Project.js";
import { Client } from "../../models/Client.js";
import { Notification } from "../../models/Notification.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "../..");
const PORT = 7895;
const BASE = `http://127.0.0.1:${PORT}`;
const BANK_KEY = "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";
const PASSWORD = "password123";

const results = [];
async function check(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`PASS  ${name}`);
  } catch (err) {
    results.push({ name, ok: false, error: err });
    console.log(`FAIL  ${name}\n      ${err.message}`);
  }
}

function sessionFrom(res) {
  const list = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
  const raw = list[0] || res.headers.get("set-cookie");
  return raw ? raw.split(";")[0] : null;
}

async function request(cookie, urlPath, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (cookie) headers.cookie = cookie;
  if (options.accept) headers.accept = options.accept;
  let body;
  if (options.form) {
    headers["content-type"] = "application/x-www-form-urlencoded";
    body = new URLSearchParams(options.form).toString();
  } else if (options.json !== undefined) {
    headers["content-type"] = "application/json";
    body = JSON.stringify(options.json);
  }
  return fetch(BASE + urlPath, {
    method: options.method || "GET",
    headers,
    body,
    redirect: "manual",
  });
}

async function login(email, password = PASSWORD) {
  const res = await request(null, "/login", {
    method: "POST",
    form: { email, password },
  });
  return { res, cookie: sessionFrom(res) || null };
}

function waitForServer(child) {
  return new Promise((resolve, reject) => {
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
}

async function main() {
  const mongod = await MongoMemoryServer.create();
  const uri = mongod.getUri();
  await mongoose.connect(uri);

  const passwordHash = await bcrypt.hash(PASSWORD, 10);
  const owner = await User.create({ name: "Owner", email: "owner@test.com", passwordHash, role: "owner", isActive: true });
  const managerA = await User.create({ name: "Manager A", email: "mana@test.com", passwordHash, role: "admin", isActive: true });
  const managerB = await User.create({ name: "Manager B", email: "manb@test.com", passwordHash, role: "admin", isActive: true });
  const deactivated = await User.create({ name: "Manager Off", email: "manoff@test.com", passwordHash, role: "admin", isActive: false, disabledAt: new Date() });
  const editor = await User.create({ name: "Editor One", email: "editor@test.com", passwordHash, role: "editor", isActive: true, upiId: "editor@upi" });
  const otherEditor = await User.create({ name: "Editor Two", email: "editor2@test.com", passwordHash, role: "editor", isActive: true, upiId: "other@upi" });
  const client = await Client.create({ name: "Test Client", createdBy: owner._id });

  const makeProject = (name, overrides = {}) =>
    Project.create({
      client: { name: client.name },
      clientRef: client._id,
      projectName: name,
      status: "completed",
      assignedEditor: editor._id,
      manager: managerA._id,
      ownerAssignment: "admin",
      ownerAdmin: managerA._id,
      editorAmount: 1000,
      payment: {
        clientAmount: 5000,
        amount: 5000,
        editorAmount: 1000,
        editor: { status: "pending", responsiblePayer: "owner", responsibleManager: managerA._id },
      },
      completedAt: new Date(),
      createdBy: owner._id,
      ...overrides,
    });

  const pOwnerResp = await makeProject("Owner Responsible");
  const pUnpaidOwnerResp = await makeProject("Owner Responsible Unpaid", {
    editorAmount: 800,
    payment: {
      clientAmount: 4000,
      amount: 4000,
      editorAmount: 800,
      editor: { status: "pending", responsiblePayer: "owner", responsibleManager: managerA._id },
    },
  });
  const pManagerResp = await makeProject("Manager Responsible Paid", {
    editorAmount: 2000,
    payment: {
      clientAmount: 7000,
      amount: 7000,
      editorAmount: 2000,
      editor: { status: "pending", responsiblePayer: "manager", responsibleManager: managerA._id },
    },
  });
  const pManagerResp2 = await makeProject("Manager Responsible Cross Check", {
    editorAmount: 600,
    payment: {
      clientAmount: 3500,
      amount: 3500,
      editorAmount: 600,
      editor: { status: "pending", responsiblePayer: "manager", responsibleManager: managerA._id },
    },
  });
  const pManagerBResp = await makeProject("Manager B Responsible", {
    editorAmount: 500,
    manager: managerB._id,
    ownerAdmin: managerB._id,
    payment: {
      clientAmount: 3000,
      amount: 3000,
      editorAmount: 500,
      editor: { status: "pending", responsiblePayer: "manager", responsibleManager: managerB._id },
    },
  });
  const pLegacy = await makeProject("Legacy Completed", {
    editorAmount: 300,
    manager: undefined,
    ownerAdmin: undefined,
    payment: { clientAmount: 1200, amount: 1200, editorAmount: 300, editor: { status: "pending" } },
  });
  const pManagerPending = await makeProject("Manager Pending", {
    editorAmount: 700,
    payment: {
      clientAmount: 2500,
      amount: 2500,
      editorAmount: 700,
      editor: { status: "pending", responsiblePayer: "manager", responsibleManager: managerA._id },
    },
  });
  const pPendingAssign = await Project.create({
    client: { name: client.name },
    clientRef: client._id,
    projectName: "Pending Assignment",
    status: "pending_assignment",
    manager: managerA._id,
    ownerAdmin: managerA._id,
    ownerAssignment: "admin",
    createdBy: owner._id,
    payment: { clientAmount: 100, amount: 100, editorAmount: 0 },
  });

  const child = spawn("node", ["server.js"], {
    cwd: ROOT,
    env: {
      ...process.env,
      MONGODB_URI: uri,
      PORT: String(PORT),
      SESSION_SECRET: "integration-secret",
      BANK_DETAILS_KEY: BANK_KEY,
      NODE_ENV: "test",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  try {
    await waitForServer(child);

    // --- Authentication baseline ---
    const ownerLogin = await login("owner@test.com");
    const ownerCookie = ownerLogin.cookie;
    const adminALogin = await login("mana@test.com");
    const adminACookie = adminALogin.cookie;
    const adminBLogin = await login("manb@test.com");
    const adminBCookie = adminBLogin.cookie;
    const editorLogin = await login("editor@test.com");
    const editorCookie = editorLogin.cookie;
    const offLogin = await login("manoff@test.com");

    await check("Owner and Manager can log in", async () => {
      assert.ok(ownerCookie);
      assert.ok(adminACookie);
      assert.equal(ownerLogin.res.status, 302);
      assert.equal(adminALogin.res.status, 302);
    });

    await check("Deactivated Manager cannot log in or access the admin workspace", async () => {
      assert.equal(offLogin.res.status, 302);
      assert.equal(offLogin.res.headers.get("location"), "/login");
      const denied = await request(offLogin.cookie, "/admin/workspace");
      assert.equal(denied.status, 302);
      assert.equal(denied.headers.get("location"), "/login");
      const res = await request(adminACookie, "/admin/workspace");
      assert.equal(res.status, 200);
    });

    // --- Phase 1: Manager management ---
    await check("Owner can open Manager management UI", async () => {
      const res = await request(ownerCookie, "/admin/managers");
      assert.equal(res.status, 200);
      assert.match(await res.text(), /Managers/);
    });

    await check("Admin/Manager cannot list Managers via direct API", async () => {
      const res = await request(adminACookie, "/admin/managers", { accept: "application/json" });
      assert.equal(res.status, 403);
      assert.equal((await res.json()).error, "Owner access only.");
    });

    await check("Admin/Manager cannot create a Manager through the API", async () => {
      const before = await User.countDocuments({ email: "created-by-admin@test.com" });
      const res = await request(adminACookie, "/admin/managers", {
        method: "POST",
        accept: "application/json",
        form: { name: "Nope", email: "created-by-admin@test.com", password: "password123" },
      });
      assert.equal(res.status, 403);
      assert.equal(await User.countDocuments({ email: "created-by-admin@test.com" }), before);
    });

    const createdManagerEmail = "newmanager@test.com";
    let createdManagerId = null;
    await check("Owner creates a Manager (Admin technical role, active account)", async () => {
      const res = await request(ownerCookie, "/admin/managers", {
        method: "POST",
        accept: "application/json",
        form: { name: "New Manager", email: createdManagerEmail, password: "password123" },
      });
      assert.equal(res.status, 201);
      const body = await res.json();
      createdManagerId = body.manager.id;
      const doc = await User.findById(createdManagerId);
      assert.equal(doc.role, "admin");
      assert.equal(doc.isActive, true);
      assert.equal(doc.isManager, undefined);
      assert.equal(doc.managerStatus, undefined);
      assert.equal(doc.disabledAt, null);
    });

    await check("Owner edits a Manager", async () => {
      const res = await request(ownerCookie, `/admin/managers/${createdManagerId}/edit`, {
        method: "POST",
        accept: "application/json",
        form: { name: "Renamed Manager", email: createdManagerEmail },
      });
      assert.equal(res.status, 200);
      const doc = await User.findById(createdManagerId);
      assert.equal(doc.name, "Renamed Manager");
    });

    await check("Owner deactivates a Manager using isActive/disabledAt", async () => {
      const res = await request(ownerCookie, `/admin/managers/${createdManagerId}/deactivate`, {
        method: "POST",
        accept: "application/json",
      });
      assert.equal(res.status, 200);
      const doc = await User.findById(createdManagerId);
      assert.equal(doc.isActive, false);
      assert.ok(doc.disabledAt instanceof Date);
    });

    await check("Deactivated Manager cannot be assigned to a new project", async () => {
      const before = await Project.countDocuments({ projectName: "Deactivated Manager Assignment" });
      const res = await request(ownerCookie, "/admin/projects", {
        method: "POST",
        form: {
          clientMode: "existing",
          clientId: String(client._id),
          clientName: client.name,
          projectName: "Deactivated Manager Assignment",
          type: "Short",
          projectFilesLink: "https://drive.google.com/files",
          supervisor: String(deactivated._id),
          commissionRateType: "fixed",
          commissionRateValue: "100",
          clientAmount: "1000",
        },
      });
      assert.equal(res.status, 302);
      assert.equal(res.headers.get("location"), "/admin/projects/new");
      assert.equal(await Project.countDocuments({ projectName: "Deactivated Manager Assignment" }), before);
    });

    await check("Manager deletion is blocked when historical projects reference them", async () => {
      const res = await request(ownerCookie, `/admin/managers/${managerA._id}/delete`, {
        method: "POST",
        accept: "application/json",
      });
      assert.equal(res.status, 409);
      assert.ok(await User.findById(managerA._id));
    });

    await check("Unreferenced Manager can be safely deleted", async () => {
      const res = await request(ownerCookie, `/admin/managers/${createdManagerId}/delete`, {
        method: "POST",
        accept: "application/json",
      });
      assert.equal(res.status, 200);
      assert.equal(await User.findById(createdManagerId), null);
    });

    await check("Owner project creation records Manager attribution and payer responsibility", async () => {
      const res = await request(ownerCookie, "/admin/projects", {
        method: "POST",
        form: {
          clientMode: "existing",
          clientId: String(client._id),
          clientName: client.name,
          projectName: "Owner Created Manager Payer",
          type: "Short",
          projectFilesLink: "https://drive.google.com/files",
          supervisor: String(managerA._id),
          commissionRateType: "fixed",
          commissionRateValue: "500",
          clientAmount: "4000",
        },
      });
      assert.equal(res.status, 302);
      const location = res.headers.get("location");
      assert.match(location, /^\/admin\/projects\/[a-f0-9]{24}$/);
      const project = await Project.findById(location.split("/").pop());
      assert.equal(String(project.manager), String(managerA._id));
      assert.equal(String(project.ownerAdmin), String(managerA._id));
      assert.equal(project.ownerAssignment, "admin");
      assert.equal(project.payment.editor.responsiblePayer, "manager");
      assert.equal(String(project.payment.editor.responsibleManager), String(managerA._id));
      assert.equal(String(project.managerCommission.manager), String(managerA._id));
      assert.equal(project.managerCommission.rateType, "fixed");
      assert.equal(project.managerCommission.rateValue, 500);
      assert.equal(project.managerCommission.amount, 500);
      assert.equal(project.managerCommission.amountConfirmed, true);
      assert.equal(project.managerCommission.status, "pending");
      assert.ok(project.managerCommission.history.length >= 1);
      // Keep later financial-baseline assertions isolated from this fixture.
      await Project.deleteOne({ _id: project._id });
    });

    await check("Owner supervisor without commission is rejected", async () => {
      const before = await Project.countDocuments({ projectName: "Supervisor Missing Commission" });
      const res = await request(ownerCookie, "/admin/projects", {
        method: "POST",
        form: {
          clientMode: "existing",
          clientId: String(client._id),
          clientName: client.name,
          projectName: "Supervisor Missing Commission",
          type: "Short",
          projectFilesLink: "https://drive.google.com/files",
          supervisor: String(managerA._id),
          clientAmount: "1000",
        },
      });
      assert.equal(res.status, 302);
      assert.equal(res.headers.get("location"), "/admin/projects/new");
      assert.equal(await Project.countDocuments({ projectName: "Supervisor Missing Commission" }), before);
    });

    await check("Owner supervisor with unknown commission rate is rejected", async () => {
      const before = await Project.countDocuments({ projectName: "Supervisor Bad Rate" });
      const res = await request(ownerCookie, "/admin/projects", {
        method: "POST",
        form: {
          clientMode: "existing",
          clientId: String(client._id),
          clientName: client.name,
          projectName: "Supervisor Bad Rate",
          type: "Short",
          projectFilesLink: "https://drive.google.com/files",
          supervisor: String(managerA._id),
          commissionRateType: "bogus",
          commissionRateValue: "10",
          clientAmount: "1000",
        },
      });
      assert.equal(res.status, 302);
      assert.equal(res.headers.get("location"), "/admin/projects/new");
      assert.equal(await Project.countDocuments({ projectName: "Supervisor Bad Rate" }), before);
    });

    await check("Owner choosing no manager ignores submitted commission input", async () => {
      const res = await request(ownerCookie, "/admin/projects", {
        method: "POST",
        form: {
          clientMode: "existing",
          clientId: String(client._id),
          clientName: client.name,
          projectName: "Owner Supervises Direct",
          type: "Short",
          projectFilesLink: "https://drive.google.com/files",
          supervisor: "owner",
          commissionRateType: "fixed",
          commissionRateValue: "999",
          clientAmount: "1500",
        },
      });
      assert.equal(res.status, 302);
      const location = res.headers.get("location");
      assert.match(location, /^\/admin\/projects\/[a-f0-9]{24}$/);
      const project = await Project.findById(location.split("/").pop());
      assert.equal(project.manager, null);
      assert.equal(project.ownerAdmin, null);
      assert.equal(project.ownerAssignment, "direct");
      assert.equal(project.payment.editor.responsiblePayer, "owner");
      assert.equal(project.payment.editor.responsibleManager, null);
      assert.equal(project.managerCommission.amountConfirmed, false);
      assert.equal(project.managerCommission.amount, null);
      assert.equal(project.managerCommission.history.length, 0);
    });

    let percentageProjectId = null;
    await check("Owner supervisor with percentage saves pending rate without an amount", async () => {
      const res = await request(ownerCookie, "/admin/projects", {
        method: "POST",
        form: {
          clientMode: "existing",
          clientId: String(client._id),
          clientName: client.name,
          projectName: "Owner Supervises Percentage",
          type: "Short",
          projectFilesLink: "https://drive.google.com/files",
          supervisor: String(managerB._id),
          commissionRateType: "percentage",
          commissionRateValue: "12.5",
          clientAmount: "2000",
        },
      });
      assert.equal(res.status, 302);
      const location = res.headers.get("location");
      assert.match(location, /^\/admin\/projects\/[a-f0-9]{24}$/);
      percentageProjectId = location.split("/").pop();
      const project = await Project.findById(percentageProjectId);
      assert.equal(String(project.manager), String(managerB._id));
      assert.equal(String(project.ownerAdmin), String(managerB._id));
      assert.equal(project.ownerAssignment, "admin");
      assert.equal(project.payment.editor.responsiblePayer, "manager");
      assert.equal(String(project.payment.editor.responsibleManager), String(managerB._id));
      assert.equal(project.managerCommission.rateType, "percentage");
      assert.equal(project.managerCommission.rateValue, 12.5);
      assert.equal(project.managerCommission.amount, null);
      assert.equal(project.managerCommission.amountConfirmed, false);
      assert.equal(project.managerCommission.status, "pending");
    });

    await check("Non-owner cannot set supervisor or commission on project", async () => {
      const res = await request(adminACookie, "/admin/projects", {
        method: "POST",
        form: {
          clientMode: "existing",
          clientId: String(client._id),
          clientName: client.name,
          projectName: "Admin Ignores Supervisor",
          type: "Short",
          projectFilesLink: "https://drive.google.com/files",
          supervisor: String(managerA._id),
          commissionRateType: "fixed",
          commissionRateValue: "900",
          clientAmount: "1200",
        },
      });
      assert.equal(res.status, 302);
      const location = res.headers.get("location");
      assert.match(location, /^\/admin\/projects\/[a-f0-9]{24}$/);
      const project = await Project.findById(location.split("/").pop());
      assert.equal(project.manager, null);
      assert.equal(project.ownerAdmin, null);
      assert.equal(project.ownerAssignment, null);
      assert.equal(project.payment.editor.responsiblePayer, "owner");
      assert.equal(project.managerCommission.amountConfirmed, false);
      assert.equal(project.managerCommission.history.length, 0);
    });

    await check("Owner edit can change supervisor and commission while keeping history", async () => {
      assert.ok(percentageProjectId);
      const historyBefore = (await Project.findById(percentageProjectId)).managerCommission.history.length;

      // Switch to owner-supervised: manager fields clear, history stays.
      const resOwner = await request(ownerCookie, `/admin/projects/${percentageProjectId}/edit`, {
        method: "POST",
        form: {
          clientName: client.name,
          projectName: "Owner Supervises Percentage",
          type: "Short",
          projectFilesLink: "https://drive.google.com/files",
          supervisor: "owner",
          commissionRateType: "fixed",
          commissionRateValue: "123",
        },
      });
      assert.equal(resOwner.status, 302);
      assert.equal(resOwner.headers.get("location"), `/admin/projects/${percentageProjectId}`);
      const direct = await Project.findById(percentageProjectId);
      assert.equal(direct.manager, null);
      assert.equal(direct.ownerAdmin, null);
      assert.equal(direct.ownerAssignment, "direct");
      assert.equal(direct.payment.editor.responsiblePayer, "owner");
      assert.equal(direct.payment.editor.responsibleManager, null);
      assert.equal(direct.managerCommission.manager, null);
      assert.equal(direct.managerCommission.rateType, "unconfirmed");
      assert.equal(direct.managerCommission.rateValue, null);
      assert.equal(direct.managerCommission.amount, null);
      assert.equal(direct.managerCommission.amountConfirmed, false);
      assert.equal(direct.managerCommission.history.length, historyBefore);

      const commissionsAfterDirect = await request(ownerCookie, "/admin/manager-commissions");
      assert.equal(commissionsAfterDirect.status, 200);
      assert.equal((await commissionsAfterDirect.text()).includes("Owner Supervises Percentage"), false);
      const managerPendingAfterDirect = await request(ownerCookie, "/admin/payment-status?list=jrAdminPending");
      assert.equal(managerPendingAfterDirect.status, 200);
      assert.equal((await managerPendingAfterDirect.text()).includes("Owner Supervises Percentage"), false);

      // Switch to manager-supervised with a fixed commission.
      const resManager = await request(ownerCookie, `/admin/projects/${percentageProjectId}/edit`, {
        method: "POST",
        form: {
          clientName: client.name,
          projectName: "Owner Supervises Percentage",
          type: "Short",
          projectFilesLink: "https://drive.google.com/files",
          supervisor: String(managerA._id),
          commissionRateType: "fixed",
          commissionRateValue: "750",
        },
      });
      assert.equal(resManager.status, 302);
      assert.equal(resManager.headers.get("location"), `/admin/projects/${percentageProjectId}`);
      const managed = await Project.findById(percentageProjectId);
      assert.equal(String(managed.manager), String(managerA._id));
      assert.equal(String(managed.ownerAdmin), String(managerA._id));
      assert.equal(managed.ownerAssignment, "admin");
      assert.equal(managed.payment.editor.responsiblePayer, "manager");
      assert.equal(String(managed.payment.editor.responsibleManager), String(managerA._id));
      assert.equal(managed.managerCommission.rateType, "fixed");
      assert.equal(managed.managerCommission.rateValue, 750);
      assert.equal(managed.managerCommission.amount, 750);
      assert.equal(managed.managerCommission.amountConfirmed, true);
      assert.equal(managed.managerCommission.status, "pending");
      assert.equal(managed.managerCommission.history.length, historyBefore + 1);
      // Keep later financial-baseline assertions isolated from this fixture.
      await Project.deleteOne({ _id: percentageProjectId });
    });

    await check("Paid commission survives switching supervisor to owner and stays attributed to original manager", async () => {
      const createRes = await request(ownerCookie, "/admin/projects", {
        method: "POST",
        form: {
          clientMode: "existing",
          clientId: String(client._id),
          clientName: client.name,
          projectName: "Paid Commission Switch To Owner",
          type: "Short",
          projectFilesLink: "https://drive.google.com/files",
          supervisor: String(managerB._id),
          commissionRateType: "fixed",
          commissionRateValue: "450",
          clientAmount: "2000",
        },
      });
      assert.equal(createRes.status, 302);
      const projectId = createRes.headers.get("location").split("/").pop();
      try {
        const payRes = await request(ownerCookie, `/admin/projects/${projectId}/commission/paid`, {
          method: "POST",
          accept: "application/json",
        });
        assert.equal(payRes.status, 200);

        const editRes = await request(ownerCookie, `/admin/projects/${projectId}/edit`, {
          method: "POST",
          form: {
            clientName: client.name,
            projectName: "Paid Commission Switch To Owner",
            type: "Short",
            projectFilesLink: "https://drive.google.com/files",
            supervisor: "owner",
            commissionRateType: "fixed",
            commissionRateValue: "999",
          },
        });
        assert.equal(editRes.status, 302);
        const edited = await Project.findById(projectId);
        assert.equal(edited.manager, null);
        assert.equal(edited.ownerAdmin, null);
        assert.equal(edited.ownerAssignment, "direct");
        assert.equal(edited.payment.editor.responsiblePayer, "owner");
        assert.equal(edited.payment.editor.responsibleManager, null);
        assert.equal(String(edited.managerCommission.manager), String(managerB._id));
        assert.equal(edited.managerCommission.rateType, "fixed");
        assert.equal(edited.managerCommission.rateValue, 450);
        assert.equal(edited.managerCommission.amount, 450);
        assert.equal(edited.managerCommission.amountConfirmed, true);
        assert.equal(edited.managerCommission.status, "paid");
        assert.ok(edited.managerCommission.paidAt);
        assert.ok(edited.managerCommission.history.some((entry) => entry.action === "paid"));

        const paidCommissions = await request(ownerCookie, `/admin/manager-commissions?manager=${managerB._id}`);
        assert.equal(paidCommissions.status, 200);
        const paidCommissionsHtml = await paidCommissions.text();
        assert.match(paidCommissionsHtml, /Paid Commission Switch To Owner/);
        assert.match(paidCommissionsHtml, /tag--ok/);

        const managerPaid = await request(ownerCookie, "/admin/payment-status?list=jrAdminPaid");
        assert.equal(managerPaid.status, 200);
        assert.match(await managerPaid.text(), /Paid Commission Switch To Owner/);
        const managerPending = await request(ownerCookie, "/admin/payment-status?list=jrAdminPending");
        assert.equal(managerPending.status, 200);
        assert.equal((await managerPending.text()).includes("Paid Commission Switch To Owner"), false);
      } finally {
        await Project.deleteOne({ _id: projectId });
      }
    });

    await check("Reopening a completed project clears completedAt", async () => {
      const project = await Project.create({
        client: { name: client.name },
        clientRef: client._id,
        projectName: "Reopen Clears CompletedAt",
        status: "completed",
        assignedEditor: editor._id,
        completedAt: new Date(),
        createdBy: owner._id,
      });
      try {
        const res = await request(ownerCookie, `/admin/projects/${project._id}/transition`, {
          method: "POST",
          form: { toStatus: "ongoing" },
        });
        assert.equal(res.status, 302);
        const reopened = await Project.findById(project._id);
        assert.equal(reopened.status, "ongoing");
        assert.equal(reopened.completedAt, null);
      } finally {
        await Project.deleteOne({ _id: project._id });
      }
    });

    await check("Manager supervisor with Editor + Editor Amount saves both on create and edit", async () => {
      const clientBefore = await Project.countDocuments({ projectName: "Manager Supervisor With Editor" });
      const res = await request(ownerCookie, "/admin/projects", {
        method: "POST",
        form: {
          clientMode: "existing",
          clientId: String(client._id),
          clientName: client.name,
          projectName: "Manager Supervisor With Editor",
          type: "Short",
          projectFilesLink: "https://drive.google.com/files",
          supervisor: String(managerB._id),
          commissionRateType: "percentage",
          commissionRateValue: "10",
          assignedEditor: String(editor._id),
          editorAmount: "800",
          clientAmount: "2000",
        },
      });
      assert.equal(res.status, 302);
      const location = res.headers.get("location");
      assert.match(location, /^\/admin\/projects\/[a-f0-9]{24}$/);
      const projectId = location.split("/").pop();
      assert.equal(await Project.countDocuments({ projectName: "Manager Supervisor With Editor" }), clientBefore + 1);

      const created = await Project.findById(projectId);
      assert.equal(String(created.manager), String(managerB._id));
      assert.equal(created.ownerAssignment, "admin");
      assert.equal(created.payment.editor.responsiblePayer, "manager");
      assert.equal(String(created.assignedEditor), String(editor._id));
      assert.equal(created.editorAmount, 800);
      assert.equal(created.payment.editorAmount, 800);
      assert.equal(created.status, "assigned");
      assert.equal(created.managerCommission.rateType, "percentage");
      assert.equal(created.managerCommission.rateValue, 10);

      const editRes = await request(ownerCookie, `/admin/projects/${projectId}/edit`, {
        method: "POST",
        form: {
          clientName: client.name,
          projectName: "Manager Supervisor With Editor",
          type: "Short",
          projectFilesLink: "https://drive.google.com/files",
          supervisor: String(managerB._id),
          commissionRateType: "percentage",
          commissionRateValue: "10",
          assignedEditor: String(editor._id),
          editorAmount: "950",
        },
      });
      assert.equal(editRes.status, 302);
      assert.equal(editRes.headers.get("location"), `/admin/projects/${projectId}`);
      const edited = await Project.findById(projectId);
      assert.equal(String(edited.manager), String(managerB._id));
      assert.equal(String(edited.assignedEditor), String(editor._id));
      assert.equal(edited.editorAmount, 950);
      assert.equal(edited.payment.editorAmount, 950);
      assert.equal(edited.managerCommission.rateType, "percentage");

      await Project.deleteOne({ _id: projectId });
    });

    await check("Admin-created projects default Editor payment responsibility to Owner", async () => {
      const res = await request(adminACookie, "/admin/projects", {
        method: "POST",
        form: {
          clientMode: "existing",
          clientId: String(client._id),
          clientName: client.name,
          projectName: "Admin Created Default Responsibility",
          type: "Short",
          projectFilesLink: "https://drive.google.com/files",
          clientAmount: "2222",
        },
      });
      assert.equal(res.status, 302);
      const location = res.headers.get("location");
      const project = await Project.findById(location.split("/").pop());
      assert.equal(project.payment.editor.responsiblePayer, "owner");
      assert.equal(project.manager, null);
    });

    // --- Phase 3: Editor payment authorization ---
    const pay = (cookie, projectId, body) =>
      request(cookie, `/admin/projects/${projectId}/payment-done/editor`, {
        method: "POST",
        accept: "application/json",
        json: body || {},
      });

    await check("Admin cannot pay an Owner-responsible Editor payment", async () => {
      const res = await pay(adminACookie, pUnpaidOwnerResp._id);
      assert.equal(res.status, 403);
    });

    await check("Editor cannot mark any Editor payment paid", async () => {
      const res = await pay(editorCookie, pUnpaidOwnerResp._id);
      assert.equal(res.status, 403);
      const doc = await Project.findById(pUnpaidOwnerResp._id);
      assert.equal(doc.payment.editor.status, "pending");
    });

    await check("A Manager from another project cannot pay", async () => {
      const res = await pay(adminBCookie, pManagerResp2._id);
      assert.equal(res.status, 403);
    });

    await check("Assigned Manager can pay a Manager-responsible Editor payment", async () => {
      const res = await pay(adminACookie, pManagerResp._id, { note: "UPI ref 123" });
      assert.equal(res.status, 200);
      const doc = await Project.findById(pManagerResp._id);
      assert.equal(doc.payment.editor.status, "paid");
      assert.equal(doc.payment.editor.actualPayer, "manager");
      assert.equal(doc.payment.editor.responsiblePayer, "manager");
      assert.equal(String(doc.payment.editor.paidBy), String(managerA._id));
      assert.equal(doc.payment.editor.note, "UPI ref 123");
      assert.equal(doc.payment.editor.history.length, 1);
      assert.equal(doc.payment.editor.history[0].amount, 2000);
    });

    await check("Duplicate payment attempts are rejected without double counting", async () => {
      const res = await pay(adminACookie, pManagerResp._id);
      assert.equal(res.status, 409);
      const doc = await Project.findById(pManagerResp._id);
      assert.equal(doc.payment.editor.history.length, 1);
    });

    await check("Owner override records Owner as actual payer and keeps Manager responsibility", async () => {
      const res = await pay(ownerCookie, pManagerBResp._id, { note: "attempted override text" });
      assert.equal(res.status, 200);
      const doc = await Project.findById(pManagerBResp._id);
      assert.equal(doc.payment.editor.responsiblePayer, "manager");
      assert.equal(String(doc.payment.editor.responsibleManager), String(managerB._id));
      assert.equal(doc.payment.editor.actualPayer, "owner");
      assert.equal(doc.payment.editor.note, "Payment made by Owner.");
      assert.equal(String(doc.payment.editor.paidBy), String(owner._id));
    });

    await check("Owner can pay Owner-responsible and legacy projects", async () => {
      const r1 = await pay(ownerCookie, pOwnerResp._id);
      assert.equal(r1.status, 200);
      const r2 = await pay(ownerCookie, pLegacy._id);
      assert.equal(r2.status, 200);
      const legacy = await Project.findById(pLegacy._id);
      assert.equal(legacy.payment.editor.actualPayer, "owner");
    });

    await check("Assigned Manager can pay a second Manager-responsible project", async () => {
      const res = await pay(adminACookie, pManagerResp2._id);
      assert.equal(res.status, 200);
    });

    await check("Payment activity and editor notification are preserved", async () => {
      const doc = await Project.findById(pManagerResp._id);
      assert.ok(doc.activityTimeline.some((entry) => entry.action === "Payment made to Editor"));
      const notifications = await Notification.find({ project: pManagerResp._id, type: "payment_done" });
      assert.ok(notifications.length >= 1);
    });

    // --- Phase 2/4: Commission + dashboard ---
    await check("Admin cannot configure Manager commission", async () => {
      const res = await request(adminACookie, `/admin/projects/${pManagerResp._id}/commission`, {
        method: "POST",
        accept: "application/json",
        form: { rateType: "fixed", rateValue: "500", amount: "400", amountConfirmed: "on" },
      });
      assert.equal(res.status, 403);
    });

    await check("Owner records an explicit confirmed commission without inventing a calculation", async () => {
      const before = await request(ownerCookie, "/admin/financial-dashboard", { accept: "application/json" });
      const beforeBody = await before.json();
      assert.equal(beforeBody.commissions.totalEarned, 0);
      assert.equal(beforeBody.commissions.unconfirmedCount >= 1, true);

      const res = await request(ownerCookie, `/admin/projects/${pManagerResp._id}/commission`, {
        method: "POST",
        accept: "application/json",
        form: { rateType: "fixed", rateValue: "500", amount: "400", amountConfirmed: "on", note: "Agreed flat fee" },
      });
      assert.equal(res.status, 200);
      const doc = await Project.findById(pManagerResp._id);
      assert.equal(doc.managerCommission.amountConfirmed, true);
      assert.equal(doc.managerCommission.amount, 400);
      assert.equal(doc.managerCommission.status, "pending");
      assert.ok(doc.managerCommission.history.length >= 1);
    });

    await check("Owner Manager Commissions page lists configured commission with search/status/manager filters and global summary", async () => {
      const page = await request(ownerCookie, "/admin/manager-commissions");
      assert.equal(page.status, 200);
      const html = await page.text();
      assert.match(html, /Manager Commissions/);
      assert.match(html, /Manager Responsible Paid/);
      assert.match(html, /Manager A/);
      assert.match(html, /Fixed/);
      assert.match(html, /₹400\.00/);
      assert.match(html, /tag--pending/);
      assert.match(html, /Total Commissions/);

      const searchMatch = await request(ownerCookie, "/admin/manager-commissions?q=Manager+Responsible+Paid");
      assert.equal(searchMatch.status, 200);
      const searchHtml = await searchMatch.text();
      assert.match(searchHtml, /Manager Responsible Paid/);

      const searchMiss = await request(ownerCookie, "/admin/manager-commissions?q=does-not-exist-xyz");
      assert.equal(searchMiss.status, 200);
      const missHtml = await searchMiss.text();
      assert.match(missHtml, /No manager commissions match your filters/);
      // Summary strip is global: it still shows the configured pending amount.
      assert.match(missHtml, /₹400\.00/);

      const pendingPage = await request(ownerCookie, "/admin/manager-commissions?status=pending");
      assert.equal(pendingPage.status, 200);
      assert.match(await pendingPage.text(), /Manager Responsible Paid/);

      const paidBefore = await request(ownerCookie, "/admin/manager-commissions?status=paid");
      assert.equal(paidBefore.status, 200);
      const paidBeforeHtml = await paidBefore.text();
      assert.match(paidBeforeHtml, /No manager commissions match your filters/);
      assert.match(paidBeforeHtml, /₹400\.00/);

      const managerPage = await request(ownerCookie, `/admin/manager-commissions?manager=${managerA._id}`);
      assert.equal(managerPage.status, 200);
      assert.match(await managerPage.text(), /Manager Responsible Paid/);

      const otherManagerPage = await request(ownerCookie, `/admin/manager-commissions?manager=${managerB._id}`);
      assert.equal(otherManagerPage.status, 200);
      assert.match(await otherManagerPage.text(), /No manager commissions match your filters/);
    });

    await check("Commission payment is atomic and idempotent", async () => {
      const first = await request(ownerCookie, `/admin/projects/${pManagerResp._id}/commission/paid`, {
        method: "POST",
        accept: "application/json",
      });
      assert.equal(first.status, 200);
      const second = await request(ownerCookie, `/admin/projects/${pManagerResp._id}/commission/paid`, {
        method: "POST",
        accept: "application/json",
      });
      assert.equal(second.status, 409);
    });

    await check("Manager Commissions page reflects paid status filter and paid summary", async () => {
      const paidPage = await request(ownerCookie, "/admin/manager-commissions?status=paid");
      assert.equal(paidPage.status, 200);
      const html = await paidPage.text();
      assert.match(html, /Manager Responsible Paid/);
      assert.match(html, /tag--ok/);
      assert.match(html, /₹400\.00/);

      const pendingPage = await request(ownerCookie, "/admin/manager-commissions?status=pending");
      assert.equal(pendingPage.status, 200);
      assert.match(await pendingPage.text(), /No manager commissions match your filters/);
    });

    await check("Non-owner cannot access Manager Commissions page", async () => {
      const adminRes = await request(adminACookie, "/admin/manager-commissions", { accept: "application/json" });
      assert.equal(adminRes.status, 403);
      const editorRes = await request(editorCookie, "/admin/manager-commissions");
      assert.equal(editorRes.status, 302);
    });

    let ownerDashboard = null;
    await check("Owner financial dashboard reconciles independent fixtures", async () => {
      const res = await request(ownerCookie, "/admin/financial-dashboard", { accept: "application/json" });
      assert.equal(res.status, 200);
      ownerDashboard = await res.json();

      // Revenue/editor cost/profit are computed from completed projects only.
      assert.equal(ownerDashboard.totals.revenue, 5000 + 4000 + 7000 + 3500 + 3000 + 1200 + 2500);
      assert.equal(ownerDashboard.totals.editorCost, 1000 + 800 + 2000 + 600 + 500 + 300 + 700);
      // pManagerResp has a ₹400 confirmed paid manager commission on a completed project.
      assert.equal(
        ownerDashboard.totals.profit,
        ownerDashboard.totals.revenue - ownerDashboard.totals.editorCost - 400,
      );

      assert.equal(ownerDashboard.editorPayments.totalPayable, 1000 + 800 + 2000 + 600 + 500 + 300 + 700);
      assert.equal(ownerDashboard.editorPayments.totalPaid, 1000 + 2000 + 600 + 500 + 300);
      assert.equal(ownerDashboard.editorPayments.outstanding, 800 + 700);
      assert.equal(
        ownerDashboard.editorPayments.totalPayable - ownerDashboard.editorPayments.totalPaid,
        ownerDashboard.editorPayments.outstanding,
      );

      assert.equal(ownerDashboard.commissions.totalEarned, 400);
      assert.equal(ownerDashboard.commissions.totalPaid, 400);
      assert.equal(ownerDashboard.commissions.totalPending, 0);
    });

    await check("Owner analytics shows Manager Commission card and reduced Total Profit", async () => {
      const res = await request(ownerCookie, "/admin/analytics");
      assert.equal(res.status, 200);
      const html = await res.text();
      const fmt = (v) => `₹${Number(v).toFixed(2)}`;
      const revenue = ownerDashboard.totals.revenue;
      const editorCost = ownerDashboard.totals.editorCost;
      const expectedProfit = revenue - editorCost - 400;
      assert.ok(html.includes(`<p class="muted small">Client Revenue</p><h2 style="color:var(--success)">${fmt(revenue)}</h2>`));
      assert.ok(html.includes(`<p class="muted small">Editor Cost</p><h2 style="color:var(--danger)">${fmt(editorCost)}</h2>`));
      assert.ok(html.includes(`<p class="muted small">Manager Commission</p><h2 style="color:var(--danger)">${fmt(400)}</h2>`));
      assert.ok(
        html.includes(
          `<p class="muted small">Total Profit</p><h2 style="color:${expectedProfit >= 0 ? "var(--success)" : "var(--danger)"}">${fmt(expectedProfit)}</h2>`,
        ),
      );
    });

    await check("Role-scoped analytics isolates owner and manager lead financials", async () => {
      const managerC = await User.create({
        name: "Manager C",
        email: "managerc@test.com",
        passwordHash,
        role: "admin",
        isActive: true,
      });
      let ownerSupervised = null;
      let managerCLead = null;
      let managerBLead = null;
      try {
        ownerSupervised = await Project.create({
          client: { name: "Scope Client" },
          projectName: "Scope Owner Supervised Project",
          status: "completed",
          createdBy: owner._id,
          manager: managerC._id,
          ownerAdmin: managerC._id,
          payment: {
            amount: 11111,
            clientAmount: 11111,
            editorAmount: 2222,
            editor: { status: "pending", responsiblePayer: "manager", responsibleManager: managerC._id },
          },
          managerCommission: {
            manager: managerC._id,
            rateType: "fixed",
            rateValue: 333,
            amount: 333,
            amountConfirmed: true,
            status: "paid",
          },
          completedAt: new Date(),
        });
        managerCLead = await Project.create({
          client: { name: "Lead C Client" },
          projectName: "Scope Manager C Lead Project",
          status: "completed",
          createdBy: managerC._id,
          payment: {
            amount: 44444,
            clientAmount: 44444,
            editorAmount: 5555,
            editor: { status: "pending", responsiblePayer: "owner" },
          },
          managerCommission: {
            manager: managerC._id,
            rateType: "fixed",
            rateValue: 666,
            amount: 666,
            amountConfirmed: true,
            status: "paid",
          },
          completedAt: new Date(),
        });
        managerBLead = await Project.create({
          client: { name: "Lead B Client" },
          projectName: "Scope Manager B Lead Project",
          status: "completed",
          createdBy: managerB._id,
          payment: {
            amount: 77777,
            clientAmount: 77777,
            editorAmount: 8888,
            editor: { status: "pending", responsiblePayer: "owner" },
          },
          managerCommission: {
            manager: managerB._id,
            rateType: "fixed",
            rateValue: 999,
            amount: 999,
            amountConfirmed: true,
            status: "paid",
          },
          completedAt: new Date(),
        });

        const fmt = (v) => `₹${Number(v).toFixed(2)}`;
        const ownerRevenue = ownerDashboard.totals.revenue + 11111;
        const ownerEditorCost = ownerDashboard.totals.editorCost + 2222;
        const ownerCommission = 400 + 333;
        const expectedOwnerProfit = ownerRevenue - ownerEditorCost - ownerCommission;

        const ownerRes = await request(ownerCookie, "/admin/analytics");
        assert.equal(ownerRes.status, 200);
        const ownerHtml = await ownerRes.text();
        assert.ok(ownerHtml.includes(`<p class="muted small">Manager Lead Projects</p><h2>`));
        const managerIds = await User.find({ role: "admin" }).distinct("_id");
        const expectedLeadCount = await Project.countDocuments({ createdBy: { $in: managerIds } });
        assert.ok(ownerHtml.includes(`<p class="muted small">Manager Lead Projects</p><h2>${expectedLeadCount}</h2>`));
        assert.ok(ownerHtml.includes(`<p class="muted small">Client Revenue</p><h2 style="color:var(--success)">${fmt(ownerRevenue)}</h2>`));
        assert.ok(ownerHtml.includes(`<p class="muted small">Editor Cost</p><h2 style="color:var(--danger)">${fmt(ownerEditorCost)}</h2>`));
        assert.ok(ownerHtml.includes(`<p class="muted small">Manager Commission</p><h2 style="color:var(--danger)">${fmt(ownerCommission)}</h2>`));
        assert.ok(ownerHtml.includes(`<p class="muted small">Total Profit</p><h2 style="color:var(--success)">${fmt(expectedOwnerProfit)}</h2>`));
        // Manager lead money must never appear in the owner response.
        for (const forbidden of [fmt(44444), fmt(38223), fmt(77777), fmt(67890)]) {
          assert.equal(ownerHtml.includes(forbidden), false, `owner response leaked ${forbidden}`);
        }

        const managerLogin = await login("managerc@test.com");
        const managerCookie = managerLogin.cookie;
        const mgrRes = await request(managerCookie, "/admin/analytics");
        assert.equal(mgrRes.status, 200);
        const mgrHtml = await mgrRes.text();
        assert.match(mgrHtml, /My Lead Projects/);
        assert.match(mgrHtml, /Owner Projects I Supervise/);
        // Own lead full financials.
        assert.ok(mgrHtml.includes(`<p class="muted small">Client Revenue</p><h2 style="color:var(--success)">${fmt(44444)}</h2>`));
        assert.ok(mgrHtml.includes(`<p class="muted small">Editor Cost</p><h2 style="color:var(--danger)">${fmt(5555)}</h2>`));
        assert.ok(mgrHtml.includes(`<p class="muted small">Manager Commission</p><h2 style="color:var(--danger)">${fmt(666)}</h2>`));
        assert.ok(mgrHtml.includes(`<p class="muted small">My Profit</p><h2 style="color:var(--success)">${fmt(38223)}</h2>`));
        // Supervised owner-created: only Editor Cost + Manager Commission.
        assert.ok(mgrHtml.includes(`<p class="muted small">Editor Cost</p><h2 style="color:var(--danger)">${fmt(2222)}</h2>`));
        assert.ok(mgrHtml.includes(`<p class="muted small">Manager Commission</p><h2 style="color:var(--danger)">${fmt(333)}</h2>`));
        // Owner client revenue/profit and other managers' leads must be absent.
        for (const forbidden of [fmt(11111), fmt(8556), fmt(77777), fmt(8888), fmt(67890)]) {
          assert.equal(mgrHtml.includes(forbidden), false, `manager response leaked ${forbidden}`);
        }

        // Manager dashboard: replaced owner-wide money cards with scoped stats.
        const mgrDashboard = await request(managerCookie, "/admin");
        assert.equal(mgrDashboard.status, 200);
        const mgrDashboardHtml = await mgrDashboard.text();
        assert.match(mgrDashboardHtml, /My Lead Projects/);
        assert.match(mgrDashboardHtml, /Supervised Owner Projects/);
        assert.match(mgrDashboardHtml, /My Manager Commission/);
        assert.ok(mgrDashboardHtml.includes(fmt(999)));
        assert.equal(mgrDashboardHtml.includes("Client Revenue"), false);
        assert.equal(mgrDashboardHtml.includes("Editor Costs"), false);

        // /admin/profits is owner-only.
        const managerProfits = await request(managerCookie, "/admin/profits", { accept: "application/json" });
        assert.equal(managerProfits.status, 403);
        const managerProfitsHtml = await request(managerCookie, "/admin/profits");
        assert.equal(managerProfitsHtml.status, 302);
        assert.equal(managerProfitsHtml.headers.get("location"), "/");
        const ownerProfits = await request(ownerCookie, "/admin/profits");
        assert.equal(ownerProfits.status, 200);
      } finally {
        const ids = [ownerSupervised?._id, managerCLead?._id, managerBLead?._id].filter(Boolean);
        if (ids.length) await Project.deleteMany({ _id: { $in: ids } });
        await User.deleteOne({ _id: managerC._id });
      }
    });

    await check("Manager commission appears in payment status/dashboard/commissions page and paying syncs all three", async () => {
      const createRes = await request(ownerCookie, "/admin/projects", {
        method: "POST",
        form: {
          clientMode: "existing",
          clientId: String(client._id),
          clientName: client.name,
          projectName: "Sync Fixed Commission Project",
          type: "Short",
          projectFilesLink: "https://drive.google.com/files",
          supervisor: String(managerA._id),
          commissionRateType: "fixed",
          commissionRateValue: "600",
          clientAmount: "2000",
        },
      });
      assert.equal(createRes.status, 302);
      const location = createRes.headers.get("location");
      assert.match(location, /^\/admin\/projects\/[a-f0-9]{24}$/);
      const projectId = location.split("/").pop();
      assert.equal((await Project.findById(projectId)).status, "pending_assignment");

      try {
        const pendingPage = await request(ownerCookie, "/admin/payment-status?list=jrAdminPending");
        assert.equal(pendingPage.status, 200);
        const pendingHtml = await pendingPage.text();
        assert.match(pendingHtml, /class="editor-tab is-active"[^>]*>Manager — Pending/);
        assert.match(pendingHtml, /Sync Fixed Commission Project/);
        assert.match(pendingHtml, /₹600\.00/);
        assert.match(pendingHtml, /Pending Manager Payments/);

        const commissionsPage = await request(ownerCookie, "/admin/manager-commissions");
        assert.equal(commissionsPage.status, 200);
        const commissionsHtml = await commissionsPage.text();
        assert.match(commissionsHtml, /Sync Fixed Commission Project/);
        assert.match(commissionsHtml, /₹600\.00/);
        assert.match(commissionsHtml, /tag--pending/);

        const dashboardBefore = await request(ownerCookie, "/admin");
        assert.equal(dashboardBefore.status, 200);
        const dashboardBeforeHtml = await dashboardBefore.text();
        assert.match(dashboardBeforeHtml, /Manager Commissions/);
        assert.match(dashboardBeforeHtml, /1 · ₹600\.00 pending/);

        const payRes = await request(ownerCookie, `/admin/projects/${projectId}/commission/paid`, {
          method: "POST",
          accept: "application/json",
        });
        assert.equal(payRes.status, 200);

        // Paid commission on a non-completed owner-created project now counts in the all-status card.
        const analyticsNonCompleted = await request(ownerCookie, "/admin/analytics");
        assert.equal(analyticsNonCompleted.status, 200);
        assert.ok(
          (await analyticsNonCompleted.text()).includes(
            `<p class="muted small">Manager Commission</p><h2 style="color:var(--danger)">₹1000.00</h2>`,
          ),
        );

        const paidPage = await request(ownerCookie, "/admin/payment-status?list=jrAdminPaid");
        assert.equal(paidPage.status, 200);
        const paidHtml = await paidPage.text();
        assert.match(paidHtml, /class="editor-tab is-active"[^>]*>Manager — Paid/);
        assert.match(paidHtml, /Sync Fixed Commission Project/);
        assert.match(paidHtml, /tag--ok/);

        const pendingAfter = await request(ownerCookie, "/admin/payment-status?list=jrAdminPending");
        assert.equal(pendingAfter.status, 200);
        const pendingAfterHtml = await pendingAfter.text();
        assert.equal(pendingAfterHtml.includes("Sync Fixed Commission Project"), false);

        const commissionsAfter = await request(ownerCookie, "/admin/manager-commissions");
        assert.equal(commissionsAfter.status, 200);
        const commissionsAfterHtml = await commissionsAfter.text();
        assert.match(commissionsAfterHtml, /Sync Fixed Commission Project/);
        assert.match(commissionsAfterHtml, /tag--ok/);
        assert.match(commissionsAfterHtml, /paid/);

        const dashboardAfter = await request(ownerCookie, "/admin");
        assert.equal(dashboardAfter.status, 200);
        const dashboardAfterHtml = await dashboardAfter.text();
        assert.match(dashboardAfterHtml, /0 pending/);
      } finally {
        await Project.deleteOne({ _id: projectId });
      }
    });

    await check("Unconfirmed manager commission appears pending with pending calculation and cannot be paid", async () => {
      const createRes = await request(ownerCookie, "/admin/projects", {
        method: "POST",
        form: {
          clientMode: "existing",
          clientId: String(client._id),
          clientName: client.name,
          projectName: "Sync Unconfirmed Commission Project",
          type: "Short",
          projectFilesLink: "https://drive.google.com/files",
          supervisor: String(managerB._id),
          commissionRateType: "percentage",
          commissionRateValue: "10",
          clientAmount: "2000",
        },
      });
      assert.equal(createRes.status, 302);
      const projectId = createRes.headers.get("location").split("/").pop();

      try {
        const pendingPage = await request(ownerCookie, "/admin/payment-status?list=jrAdminPending");
        assert.equal(pendingPage.status, 200);
        const html = await pendingPage.text();
        assert.match(html, /Sync Unconfirmed Commission Project/);
        assert.match(html, /Pending calculation/);
        assert.match(html, /Confirm the commission amount first/);

        const payRes = await request(ownerCookie, `/admin/projects/${projectId}/commission/paid`, {
          method: "POST",
          accept: "application/json",
        });
        assert.equal(payRes.status, 400);
        const doc = await Project.findById(projectId);
        assert.equal(doc.managerCommission.status, "pending");
        assert.equal(doc.managerCommission.amountConfirmed, false);

        const dashboard = await request(ownerCookie, "/admin");
        assert.equal(dashboard.status, 200);
        assert.match(await dashboard.text(), /1 · ₹0\.00 pending/);
      } finally {
        await Project.deleteOne({ _id: projectId });
      }
    });

    await check("Analytics Manager Commission includes paid commissions on non-completed owner projects but excludes manager leads", async () => {
      const parseCards = (html) => {
        const read = (label) => {
          const m = html.match(new RegExp(`<p class="muted small">${label}</p><h2[^>]*>₹([0-9.]+)</h2>`));
          return m ? Number(m[1]) : NaN;
        };
        return {
          revenue: read("Client Revenue"),
          editorCost: read("Editor Cost"),
          commission: read("Manager Commission"),
          profit: read("Total Profit"),
        };
      };

      const beforeRes = await request(ownerCookie, "/admin/analytics");
      assert.equal(beforeRes.status, 200);
      const beforeHtml = await beforeRes.text();
      const before = parseCards(beforeHtml);
      assert.equal(before.profit, before.revenue - before.editorCost - before.commission);

      let ownerAssigned = null;
      let ownerPending = null;
      let ownerUnconfirmed = null;
      let managerLeadPaid = null;
      try {
        ownerAssigned = await Project.create({
          client: { name: "Analytics Scope Client" },
          projectName: "Analytics Assigned Paid Commission Project",
          status: "assigned",
          createdBy: owner._id,
          manager: managerA._id,
          ownerAdmin: managerA._id,
          payment: { amount: 1000, clientAmount: 1000, editorAmount: 200, editor: { status: "pending" } },
          managerCommission: {
            manager: managerA._id,
            rateType: "fixed",
            rateValue: 100,
            amount: 100,
            amountConfirmed: true,
            status: "pending",
          },
        });
        ownerPending = await Project.create({
          client: { name: "Analytics Scope Client" },
          projectName: "Analytics Assigned Pending Commission Project",
          status: "assigned",
          createdBy: owner._id,
          payment: { amount: 1000, clientAmount: 1000, editorAmount: 200, editor: { status: "pending" } },
          managerCommission: {
            manager: managerA._id,
            rateType: "fixed",
            rateValue: 150,
            amount: 150,
            amountConfirmed: true,
            status: "pending",
          },
        });
        ownerUnconfirmed = await Project.create({
          client: { name: "Analytics Scope Client" },
          projectName: "Analytics Assigned Unconfirmed Commission Project",
          status: "assigned",
          createdBy: owner._id,
          payment: { amount: 1000, clientAmount: 1000, editorAmount: 200, editor: { status: "pending" } },
          managerCommission: {
            manager: managerA._id,
            rateType: "percentage",
            rateValue: 10,
            amountConfirmed: false,
          },
        });
        managerLeadPaid = await Project.create({
          client: { name: "Manager Lead Secret Client" },
          projectName: "Analytics Manager Lead Paid Project",
          status: "completed",
          createdBy: managerB._id,
          payment: { amount: 88888, clientAmount: 88888, editorAmount: 5555, editor: { status: "pending" } },
          managerCommission: {
            manager: managerB._id,
            rateType: "fixed",
            rateValue: 777,
            amount: 777,
            amountConfirmed: true,
            status: "paid",
          },
        });

        // Before paying: pending/unconfirmed commissions and manager leads do not change the card.
        const prePayRes = await request(ownerCookie, "/admin/analytics");
        assert.equal(prePayRes.status, 200);
        const prePay = parseCards(await prePayRes.text());
        assert.equal(prePay.revenue, before.revenue);
        assert.equal(prePay.editorCost, before.editorCost);
        assert.equal(prePay.commission, before.commission);
        assert.equal(prePay.profit, before.profit);

        // Paying the commission on an assigned (non-completed) owner-created project
        // immediately reflects in Analytics without changing Revenue/Editor Cost.
        const payRes = await request(ownerCookie, `/admin/projects/${ownerAssigned._id}/commission/paid`, {
          method: "POST",
          accept: "application/json",
        });
        assert.equal(payRes.status, 200);
        const paidDoc = await Project.findById(ownerAssigned._id);
        assert.equal(paidDoc.managerCommission.status, "paid");
        assert.equal(paidDoc.status, "assigned");

        const afterRes = await request(ownerCookie, "/admin/analytics");
        assert.equal(afterRes.status, 200);
        const afterHtml = await afterRes.text();
        const after = parseCards(afterHtml);
        assert.equal(after.revenue, before.revenue);
        assert.equal(after.editorCost, before.editorCost);
        assert.equal(after.commission, before.commission + 100);
        assert.equal(after.profit, before.profit - 100);
        assert.equal(after.profit, after.revenue - after.editorCost - after.commission);
        assert.ok(
          afterHtml.includes("Manager Commission: paid confirmed commissions on owner-created projects (all statuses)."),
        );

        // Manager-created project money/commission is never exposed in owner analytics.
        for (const forbidden of ["₹88888.00", "₹5555.00", "₹777.00", "₹82556.00"]) {
          assert.equal(afterHtml.includes(forbidden), false, `owner analytics leaked ${forbidden}`);
        }
        assert.equal(afterHtml.includes("Paid to Managers"), false);
        assert.match(afterHtml, /Manager Lead Projects/);
      } finally {
        const ids = [ownerAssigned?._id, ownerPending?._id, ownerUnconfirmed?._id, managerLeadPaid?._id].filter(Boolean);
        if (ids.length) await Project.deleteMany({ _id: { $in: ids } });
      }
    });

    await check("Admin/Manager cannot access the global financial dashboard", async () => {
      const res = await request(adminACookie, "/admin/financial-dashboard", { accept: "application/json" });
      assert.equal(res.status, 403);
    });

    await check("Editor cannot access the global financial dashboard", async () => {
      const res = await request(editorCookie, "/admin/financial-dashboard", { accept: "application/json" });
      assert.equal(res.status, 403);
    });

    await check("Bulk editor-payment endpoint cannot bypass Owner responsibility", async () => {
      const res = await request(adminACookie, `/admin/editor-payments/${editor._id}/pay`, {
        method: "POST",
        accept: "application/json",
        json: { projectId: String(pUnpaidOwnerResp._id) },
      });
      assert.equal(res.status, 403);
      const doc = await Project.findById(pUnpaidOwnerResp._id);
      assert.equal(doc.payment.editor.status, "pending");
    });

    await check("Bulk editor-payment endpoint works for an authorized Manager payout", async () => {
      const res = await request(adminACookie, `/admin/editor-payments/${editor._id}/pay`, {
        method: "POST",
        accept: "application/json",
        json: { projectId: String(pManagerPending._id) },
      });
      assert.equal(res.status, 200);
      const doc = await Project.findById(pManagerPending._id);
      assert.equal(doc.payment.editor.status, "paid");
      assert.equal(doc.payment.editor.actualPayer, "manager");
    });

    await check("Pay-all skips payments the Manager is not authorized to make", async () => {
      const res = await request(adminACookie, `/admin/editor-payments/${editor._id}/pay-all`, {
        method: "POST",
        accept: "application/json",
      });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.paid, 0);
      assert.equal(body.skipped, 1);
      const doc = await Project.findById(pUnpaidOwnerResp._id);
      assert.equal(doc.payment.editor.status, "pending");
    });

    // --- Phase 5: Bank details ---
    await check("Editor can save optional bank details; response is masked", async () => {
      const res = await request(editorCookie, "/editor/profile", {
        method: "POST",
        accept: "application/json",
        json: {
          name: "Editor One",
          upiId: "editor@upi",
          accountNumber: "123456789012",
          accountHolderName: "Editor One",
          ifscCode: "HDFC0001234",
          bankName: "HDFC Bank",
          mobileNumber: "9876543210",
        },
      });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.success, true);
      assert.equal(body.bankDetails.accountNumberMasked, "•••• •••• 9012");
      assert.equal(JSON.stringify(body).includes("123456789012"), false);

      const doc = await User.findById(editor._id).lean();
      assert.ok(doc.bankDetails.accountNumberEnc.startsWith("v1:"));
      assert.equal(doc.bankDetails.accountNumberLast4, "9012");
      assert.equal(JSON.stringify(doc).includes("123456789012"), false);
      assert.equal(doc.upiId, "editor@upi");
    });

    await check("Invalid bank details are rejected", async () => {
      const res = await request(editorCookie, "/editor/profile", {
        method: "POST",
        accept: "application/json",
        json: { name: "Editor One", upiId: "editor@upi", ifscCode: "BADIFSC" },
      });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.success, false);
      assert.match(body.error, /IFSC/);
    });

    await check("Editor bank page and Admin editor view never expose the full account number", async () => {
      const editorPage = await request(editorCookie, "/editor/profile");
      const editorHtml = await editorPage.text();
      assert.equal(editorPage.status, 200);
      assert.match(editorHtml, /•••• •••• 9012/);
      assert.equal(editorHtml.includes("123456789012"), false);

      const adminPage = await request(adminACookie, `/admin/editors/${editor._id}`);
      const adminHtml = await adminPage.text();
      assert.equal(adminPage.status, 200);
      assert.match(adminHtml, /•••• •••• 9012/);
      assert.equal(adminHtml.includes("123456789012"), false);
    });

    await check("Editor profile updates only the authenticated editor", async () => {
      await request(editorCookie, "/editor/profile", {
        method: "POST",
        accept: "application/json",
        json: { name: "Editor One", upiId: "editor@upi", accountHolderName: "Editor One" },
      });
      const other = await User.findById(otherEditor._id).lean();
      assert.equal(other.upiId, "other@upi");
      assert.equal(other.name, "Editor Two");
    });

    // --- Regression: existing pages still render ---
    await check("Existing Owner/Admin/Editor pages still render", async () => {
      const pages = [
        [ownerCookie, "/admin/workspace"],
        [ownerCookie, "/admin"],
        [ownerCookie, "/admin/projects"],
        [ownerCookie, "/admin/projects/" + pPendingAssign._id],
        [ownerCookie, "/admin/payment-status"],
        [ownerCookie, "/admin/profits"],
        [adminACookie, "/admin/editor-payments"],
        [ownerCookie, "/admin/financial-dashboard"],
        [adminACookie, "/admin/workspace"],
        [adminACookie, "/admin/editors"],
        [editorCookie, "/editor/projects"],
        [editorCookie, "/editor/earnings"],
        [editorCookie, "/editor/profile"],
      ];
      for (const [cookie, url] of pages) {
        const res = await request(cookie, url);
        assert.equal(res.status, 200, `${url} returned ${res.status}`);
        const html = await res.text();
        assert.ok(html.includes('/js/soft-nav.js'), `${url} missing soft-nav script`);
        assert.ok(html.includes('id="main-content"'), `${url} missing main-content target`);
      }
      for (const publicPath of ["/", "/login", "/signup"]) {
        const res = await request(null, publicPath);
        assert.equal(res.status, 200, `${publicPath} returned ${res.status}`);
        const html = await res.text();
        assert.equal(html.includes('/js/soft-nav.js'), false, `${publicPath} should not include soft-nav`);
        assert.equal(html.includes('id="main-content"'), false, `${publicPath} should not have main-content`);
      }
    });

    await check("Editor and Manager profiles render projects and only authorized Pay buttons", async () => {
      const editorPage = await request(ownerCookie, `/admin/editors/${editor._id}`);
      assert.equal(editorPage.status, 200);
      const editorHtml = await editorPage.text();
      assert.match(editorHtml, /Assigned Projects/);
      assert.match(editorHtml, /Owner Responsible Unpaid/);
      assert.match(editorHtml, /UPI ID/);
      // The Owner may pay this pending, Owner-responsible project.
      assert.ok(editorHtml.includes(`/admin/projects/${pUnpaidOwnerResp._id}/payment-done/editor`));

      const managerPage = await request(ownerCookie, `/admin/managers/${managerA._id}`);
      assert.equal(managerPage.status, 200);
      const managerHtml = await managerPage.text();
      assert.match(managerHtml, /Commission Summary/);
      assert.match(managerHtml, /Assigned Projects/);

      // Manager B has no authority over Manager A's Owner-responsible project.
      const otherManagerPage = await request(adminBCookie, `/admin/managers/${managerA._id}`);
      assert.equal(otherManagerPage.status, 200);
      const otherManagerHtml = await otherManagerPage.text();
      assert.ok(!otherManagerHtml.includes(`/admin/projects/${pUnpaidOwnerResp._id}/payment-done/editor`));

      const editorDenied = await request(editorCookie, `/admin/managers/${managerA._id}`);
      assert.equal(editorDenied.status, 302);
    });

    await check("Legacy project documents remain readable with new optional fields", async () => {
      const legacy = await Project.findById(pLegacy._id).lean();
      assert.equal(legacy.payment.clientAmount, 1200);
      assert.equal(legacy.payment.editorAmount, 300);
      assert.equal(legacy.payment.editor.status, "paid");
      assert.equal(legacy.payment.admin.status, "pending");
      assert.equal(legacy.managerCommission.amountConfirmed, false);
      assert.equal(legacy.managerCommission.amount, null);
    });

    // --- Security hardening regression checks ---
    await check("Security headers include CSP and nosniff", async () => {
      const res = await request(null, "/");
      assert.equal(res.status, 200);
      const csp = res.headers.get("content-security-policy") || "";
      assert.match(csp, /default-src 'self'/);
      assert.match(csp, /object-src 'none'/);
      assert.match(csp, /frame-ancestors 'none'/);
      assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    });

    await check("Session cookie is HttpOnly and SameSite=Lax", async () => {
      const res = await request(null, "/login", {
        method: "POST",
        form: { email: "owner@test.com", password: PASSWORD },
      });
      assert.equal(res.status, 302);
      const raw = (typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [res.headers.get("set-cookie") || ""]).join(";");
      assert.match(raw, /HttpOnly/i);
      assert.match(raw, /SameSite=Lax/i);
    });

    await check("Login rotates the session identifier (session fixation protection)", async () => {
      const first = await request(null, "/login", {
        method: "POST",
        form: { email: "owner@test.com", password: "wrong-password" },
      });
      const before = sessionFrom(first);
      assert.ok(before);

      const second = await request(before, "/login", {
        method: "POST",
        form: { email: "owner@test.com", password: PASSWORD },
      });
      const after = sessionFrom(second);
      assert.ok(after);
      assert.notEqual(after, before);
    });

    await check("Cross-origin state-changing requests are rejected", async () => {
      const res = await request(ownerCookie, "/logout", {
        method: "POST",
        accept: "application/json",
        headers: { origin: "https://evil.example" },
      });
      assert.equal(res.status, 403);

      // Same-origin logout is still allowed.
      const ok = await request(ownerCookie, "/logout", {
        method: "POST",
        accept: "application/json",
        headers: { origin: BASE },
      });
      assert.equal(ok.status, 302);
    });

    await check("Search escapes regex metacharacters instead of failing or running wild", async () => {
      for (const q of ["(", "(a+)+$", "[abc", "a{1,999999}"]) {
        const res = await request(adminACookie, `/api/search?q=${encodeURIComponent(q)}`, {
          accept: "application/json",
        });
        assert.equal(res.status, 200);
        await res.json();
      }
    });

    await check("Repeated login failures are throttled", async () => {
      const email = "ratelimit@test.com";
      for (let i = 0; i < 10; i++) {
        const res = await request(null, "/login", {
          method: "POST",
          accept: "application/json",
          form: { email, password: "wrong-password" },
        });
        assert.equal(res.status, 302);
      }
      const blocked = await request(null, "/login", {
        method: "POST",
        accept: "application/json",
        form: { email, password: PASSWORD },
      });
      assert.equal(blocked.status, 429);
      assert.match((await blocked.json()).error, /Too many login attempts/i);
    });
  } finally {
    if (child.exitCode === null) {
      child.kill("SIGTERM");
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 5000);
        child.on("exit", () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
    await mongoose.disconnect();
    await mongod.stop();
  }

  const failed = results.filter((row) => !row.ok);
  console.log(`\nIntegration summary: ${results.length - failed.length}/${results.length} passed`);
  if (failed.length) process.exitCode = 1;
}

main().catch((err) => {
  console.error("Integration harness error:", err);
  process.exitCode = 1;
});
