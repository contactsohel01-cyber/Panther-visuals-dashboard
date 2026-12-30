import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildCommissionSummary,
  buildEditorPaymentSummary,
  buildFinancialDashboard,
  buildWorkSummary,
  getCommissionState,
} from "../../utils/financials.js";

function project(overrides = {}) {
  return {
    _id: "p",
    projectName: "Project",
    status: "completed",
    client: { name: "Client" },
    assignedEditor: { _id: "e1", name: "Editor One" },
    editorAmount: 1000,
    payment: { clientAmount: 5000, editorAmount: 1000, editor: { status: "pending" } },
    manager: { _id: "m1", name: "Manager One" },
    ...overrides,
  };
}

const projects = [
  project({ _id: "p1", editorAmount: 1000, payment: { clientAmount: 5000, editorAmount: 1000, editor: { status: "paid" } } }),
  project({ _id: "p2", editorAmount: 2000, payment: { clientAmount: 7000, editorAmount: 2000, editor: { status: "pending" } } }),
  project({
    _id: "p3",
    status: "ongoing",
    editorAmount: 4000,
    payment: { clientAmount: 9000, editorAmount: 4000, editor: { status: "pending" } },
  }),
  project({
    _id: "p4",
    assignedEditor: { _id: "e2", name: "Editor Two" },
    editorAmount: 500,
    payment: { clientAmount: 3000, editorAmount: 500, editor: { status: "paid" } },
    manager: { _id: "m2", name: "Manager Two" },
  }),
];

test("editor summary counts only completed projects, exactly once", () => {
  const summary = buildEditorPaymentSummary(projects);
  assert.equal(summary.totalPayable, 3500);
  assert.equal(summary.totalPaid, 1500);
  assert.equal(summary.totalPending, 2000);
  assert.equal(summary.outstanding, 2000);
  assert.equal(summary.rows.length, 3);
  assert.equal(summary.byEditor.length, 2);

  const editorOne = summary.byEditor.find((row) => row.editorName === "Editor One");
  assert.equal(editorOne.payable, 3000);
  assert.equal(editorOne.paid, 1000);
  assert.equal(editorOne.pending, 2000);
  assert.equal(editorOne.projectCount, 2);
});

test("profit stays Client Amount - Editor Amount - paid Manager Commission and is independent of payout status", () => {
  const dashboard = buildFinancialDashboard(projects);
  assert.equal(dashboard.totals.revenue, 15000);
  assert.equal(dashboard.totals.editorCost, 3500);
  assert.equal(dashboard.totals.profit, 11500);
  assert.equal(dashboard.totals.completedCount, 3);

  const p2 = dashboard.projectRows.find((row) => row.projectId === "p2");
  assert.equal(p2.profit, 5000);
  assert.equal(p2.editorPaymentStatus, "pending");

  const withCommission = buildFinancialDashboard([
    project({
      _id: "paid-commission",
      managerCommission: { amount: 500, amountConfirmed: true, status: "paid" },
    }),
    project({
      _id: "pending-commission",
      managerCommission: { amount: 400, amountConfirmed: true, status: "pending" },
    }),
    project({
      _id: "unconfirmed-commission",
      managerCommission: { rateType: "percentage", rateValue: 10, amountConfirmed: false },
    }),
  ]);
  assert.equal(withCommission.totals.revenue, 15000);
  assert.equal(withCommission.totals.editorCost, 3000);
  assert.equal(withCommission.totals.profit, 11500);
  const paidRow = withCommission.projectRows.find((row) => row.projectId === "paid-commission");
  assert.equal(paidRow.profit, 3500);
  const pendingRow = withCommission.projectRows.find((row) => row.projectId === "pending-commission");
  assert.equal(pendingRow.profit, 4000);
});

test("commission without a confirmed explicit amount is never calculated", () => {
  const unconfirmed = project({
    _id: "cpu",
    managerCommission: { manager: "m1", rateType: "percentage", rateValue: 10 },
  });
  const state = getCommissionState(unconfirmed);
  assert.equal(state.confirmed, false);
  assert.equal(state.amount, null);
  assert.equal(state.pending, null);

  const summary = buildCommissionSummary([unconfirmed]);
  assert.equal(summary.totalEarned, 0);
  assert.equal(summary.totalPaid, 0);
  assert.equal(summary.totalPending, 0);
  assert.equal(summary.unconfirmedCount, 1);
  assert.equal(summary.isCalculated, false);
});

test("confirmed commission totals earned, paid and pending independently of editor payouts", () => {
  const confirmedPending = project({
    _id: "c1",
    managerCommission: {
      manager: { _id: "m1", name: "Manager One" },
      rateType: "fixed",
      rateValue: 500,
      amount: 400,
      amountConfirmed: true,
      status: "pending",
    },
  });
  const confirmedPaid = project({
    _id: "c2",
    managerCommission: {
      manager: { _id: "m1", name: "Manager One" },
      rateType: "fixed",
      rateValue: 600,
      amount: 600,
      amountConfirmed: true,
      status: "paid",
      paidAt: new Date("2026-01-02T00:00:00Z"),
    },
  });

  const summary = buildCommissionSummary([confirmedPending, confirmedPaid]);
  assert.equal(summary.totalEarned, 1000);
  assert.equal(summary.totalPaid, 600);
  assert.equal(summary.totalPending, 400);
  assert.equal(summary.confirmedCount, 2);
  assert.equal(summary.unconfirmedCount, 0);

  const manager = summary.byManager[0];
  assert.equal(manager.earned, 1000);
  assert.equal(manager.paid, 600);
  assert.equal(manager.pending, 400);
});

test("work summary attributes projects to editors and managers", () => {
  const work = buildWorkSummary(projects);
  const editorOne = work.editors.find((row) => row.editorName === "Editor One");
  assert.equal(editorOne.assignedCount, 3);
  assert.equal(editorOne.completedCount, 2);
  assert.equal(editorOne.activeCount, 1);

  const managerOne = work.managers.find((row) => row.managerName === "Manager One");
  assert.equal(managerOne.projectCount, 3);
  assert.equal(managerOne.completedCount, 2);

  assert.equal(work.assignments.length, 4);
  const p2 = work.assignments.find((row) => row.projectId === "p2");
  assert.equal(p2.editorName, "Editor One");
  assert.equal(p2.managerName, "Manager One");
  assert.equal(p2.status, "completed");
  assert.equal(p2.editorAmount, 2000);
});
