// Differential tests for the aggregation-based dashboard helpers.
//
// The oracle is the pre-optimisation behaviour: plain JavaScript loops over the
// same documents, and the original countDocuments/findOne queries. Every helper
// must return exactly what that code returned, including for legacy documents
// written before the current schema defaults existed.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";

import { Project } from "../../models/Project.js";
import { User } from "../../models/User.js";
import {
  getDashboardCounts,
  getDashboardSnapshot,
  getEditorWorkload,
  loadFinancialInputs,
  computeFinancialSummary,
  getDashboardGroup,
} from "../../utils/workflow.js";

let mongod;

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri("parity"));
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

const DAY = 24 * 3600 * 1000;

function rawProject(overrides = {}) {
  return {
    projectName: "Parity Project",
    type: "Short",
    status: "ongoing",
    priority: "medium",
    assignedEditor: null,
    editorAmount: 0,
    payment: { amount: 0, clientAmount: 0, editorAmount: 0, admin: {}, editor: {} },
    activityTimeline: [],
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

test("dashboard counts and snapshot match the in-memory implementation on legacy data", async () => {
  await Project.deleteMany({});
  await User.deleteMany({});

  const editor = await User.create({
    name: "Parity Editor",
    email: "parity-editor@test.com",
    passwordHash: "x",
    role: "editor",
  });
  const idleEditor = await User.create({
    name: "Idle Editor",
    email: "idle-editor@test.com",
    passwordHash: "x",
    role: "editor",
    availability: "on_leave",
  });
  const disabledEditor = await User.create({
    name: "Disabled Editor",
    email: "disabled-editor@test.com",
    passwordHash: "x",
    role: "editor",
    availability: "busy",
    isActive: false,
  });

  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());

  const docs = [
    rawProject({ status: "pending_assignment" }),
    rawProject({ status: "assigned", assignedEditor: editor._id }),
    rawProject({ status: "ongoing", assignedEditor: editor._id }),
    rawProject({ status: "submitted", assignedEditor: editor._id }),
    rawProject({
      status: "completed",
      assignedEditor: editor._id,
      editorAmount: 3000,
      payment: { amount: 9000, clientAmount: 0, editorAmount: 0, admin: {}, editor: { status: "pending" } },
    }),
    rawProject({
      status: "completed",
      assignedEditor: editor._id,
      editorAmount: 0,
      payment: { amount: 0, clientAmount: 5000, editorAmount: 2500, admin: {}, editor: { status: "paid" } },
    }),
    // Completed but with no payout subdocument at all (pre-enum legacy record).
    rawProject({ status: "completed", assignedEditor: idleEditor._id }),
    // Overdue: past due date, not completed.
    rawProject({ status: "ongoing", assignedEditor: editor._id, dueDate: new Date(now.getTime() - 2 * DAY) }),
    // Completed and overdue: must NOT count as overdue.
    rawProject({ status: "completed", assignedEditor: editor._id, dueDate: new Date(now.getTime() - 3 * DAY) }),
    // Upcoming deadlines for two editors.
    rawProject({ status: "ongoing", assignedEditor: editor._id, dueDate: new Date(now.getTime() + 4 * DAY) }),
    rawProject({ status: "ongoing", assignedEditor: editor._id, dueDate: new Date(now.getTime() + 6 * DAY) }),
    rawProject({ status: "assigned", assignedEditor: idleEditor._id, dueDate: new Date(now.getTime() + 2 * DAY) }),
    // Created today, and created earlier.
    rawProject({ status: "assigned", createdAt: new Date(todayStart.getTime() + 1000) }),
    rawProject({ status: "assigned", createdAt: new Date(todayStart.getTime() - 5 * DAY) }),
  ];

  await Project.collection.insertMany(docs);
  // A legacy row with no status at all: buckets ignore it, total still counts it.
  await Project.collection.insertOne({ projectName: "No Status", payment: {}, createdAt: now, updatedAt: now });

  const all = await Project.find().lean();

  // Oracle: the previous implementations.
  const expectedCounts = {
    new: 0,
    unassigned: 0,
    active: 0,
    review: 0,
    revision: 0,
    completed: 0,
    payment: 0,
    paid: 0,
    total: all.length,
  };
  for (const p of all) {
    const group = getDashboardGroup(p.status);
    if (expectedCounts[group] !== undefined) expectedCounts[group]++;
  }

  const expectedSnapshot = {
    projectsToday: await Project.countDocuments({ createdAt: { $gte: todayStart } }),
    pendingAssignment: await Project.countDocuments({ status: "pending_assignment" }),
    assigned: await Project.countDocuments({ status: "assigned" }),
    ongoing: await Project.countDocuments({ status: "ongoing" }),
    submitted: await Project.countDocuments({ status: "submitted" }),
    completed: await Project.countDocuments({ status: "completed" }),
    waitingPayment: await Project.countDocuments({ status: "completed", "payment.editor.status": "pending" }),
    paid: await Project.countDocuments({ status: "completed", "payment.editor.status": "paid" }),
    overdue: await Project.countDocuments({
      dueDate: { $lt: now, $ne: null },
      status: { $nin: ["completed"] },
    }),
  };

  assert.deepEqual(await getDashboardCounts(Project), expectedCounts);

  const snapshot = await getDashboardSnapshot(Project, { istStart: todayStart, now });
  assert.deepEqual(snapshot.counts, expectedCounts);
  assert.equal(snapshot.projectsToday, expectedSnapshot.projectsToday);
  assert.equal(snapshot.overdueProjects, expectedSnapshot.overdue);
  assert.equal(snapshot.waitingPayment, expectedSnapshot.waitingPayment);
  assert.equal(snapshot.paid, expectedSnapshot.paid);
  assert.equal(snapshot.byStatus.pending_assignment, expectedSnapshot.pendingAssignment);
  assert.equal(snapshot.byStatus.assigned, expectedSnapshot.assigned);
  assert.equal(snapshot.byStatus.ongoing, expectedSnapshot.ongoing);
  assert.equal(snapshot.byStatus.submitted, expectedSnapshot.submitted);
  assert.equal(snapshot.byStatus.completed, expectedSnapshot.completed);

  // Workload: compare against the old four-queries-per-editor implementation.
  const workload = await getEditorWorkload(Project, { now });
  for (const e of [editor, idleEditor, disabledEditor]) {
    const expected = {
      activeCount: await Project.countDocuments({
        assignedEditor: e._id,
        status: { $in: ["assigned", "ongoing"] },
      }),
      workingCount: await Project.countDocuments({ assignedEditor: e._id, status: "ongoing" }),
      pendingPayment: await Project.countDocuments({
        assignedEditor: e._id,
        status: "completed",
        "payment.editor.status": "pending",
      }),
      upcomingDeadline: await Project.findOne({
        assignedEditor: e._id,
        dueDate: { $gte: now, $ne: null },
        status: { $nin: ["completed"] },
      })
        .select("dueDate projectName")
        .sort({ dueDate: 1 })
        .lean(),
    };
    const actual = workload.get(String(e._id)) || {
      activeCount: 0,
      workingCount: 0,
      pendingPayment: 0,
      upcomingDeadline: null,
    };
    assert.equal(actual.activeCount, expected.activeCount, `${e.name} activeCount`);
    assert.equal(actual.workingCount, expected.workingCount, `${e.name} workingCount`);
    assert.equal(actual.pendingPayment, expected.pendingPayment, `${e.name} pendingPayment`);
    if (expected.upcomingDeadline) {
      assert.ok(actual.upcomingDeadline, `${e.name} should have an upcoming deadline`);
      assert.equal(
        new Date(actual.upcomingDeadline.dueDate).toISOString(),
        new Date(expected.upcomingDeadline.dueDate).toISOString(),
        `${e.name} deadline date`,
      );
      assert.equal(actual.upcomingDeadline.projectName, expected.upcomingDeadline.projectName);
    } else {
      assert.equal(actual.upcomingDeadline, null, `${e.name} should have no deadline`);
    }
  }

  // Financial summary: projection-restricted load must equal the full load.
  const summaryFromProjection = computeFinancialSummary(await loadFinancialInputs(Project));
  const summaryFromAllDocs = computeFinancialSummary(all.filter((p) => p.status === "completed"));
  assert.deepEqual(summaryFromProjection, summaryFromAllDocs);
  // Legacy fallbacks: payment.amount stands in for clientAmount, and
  // payment.editorAmount stands in for a zero top-level editorAmount.
  assert.equal(summaryFromProjection.completedCount, 4);
  assert.equal(summaryFromProjection.totalClientAmount, 14000);
  assert.equal(summaryFromProjection.totalEditorAmount, 5500);
  assert.equal(summaryFromProjection.totalManagerCommission, 0);
  assert.equal(summaryFromProjection.totalProfit, 8500);
  // Only the 3000 payout is pending; rows without a payout subdocument are not.
  assert.equal(summaryFromProjection.pendingPayment, 3000);
  assert.equal(summaryFromProjection.paymentMade, 2500);
  assert.equal(summaryFromProjection.totalPaid, 1);
});

test("counts respect an editor scope filter", async () => {
  const editor = await User.findOne({ email: "parity-editor@test.com" });
  const scoped = await getDashboardCounts(Project, { assignedEditor: editor._id });
  const expected = {
    new: 0,
    unassigned: 0,
    active: 0,
    review: 0,
    revision: 0,
    completed: 0,
    payment: 0,
    paid: 0,
    total: 0,
  };
  const docs = await Project.find({ assignedEditor: editor._id }).lean();
  for (const p of docs) {
    const group = getDashboardGroup(p.status);
    if (expected[group] !== undefined) expected[group]++;
    expected.total++;
  }
  assert.deepEqual(scoped, expected);
  assert.equal(scoped.total, docs.length);
});
