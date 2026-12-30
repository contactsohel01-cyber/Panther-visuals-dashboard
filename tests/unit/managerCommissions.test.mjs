import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CONFIGURED_COMMISSION_MATCH,
  hasConfiguredCommission,
  latestCommissionActivity,
  buildManagerCommissionRows,
  filterManagerCommissionRows,
  getManagerFilterOptions,
  summarizeManagerCommissionRows,
  getManagerCommissionSummary,
  splitManagerCommissionRows,
  getManagerCommissionBuckets,
} from "../../utils/managerCommissions.js";
import { splitOwnerAnalyticsProjects } from "../../utils/analyticsScope.js";
import { computeFinancialSummary } from "../../utils/workflow.js";

function makeProject(overrides = {}) {
  return {
    _id: "p1",
    projectName: "Alpha Project",
    clientRef: { name: "Acme Client" },
    manager: { _id: "m1", name: "Manager One" },
    ownerAdmin: null,
    updatedAt: new Date("2026-01-01T00:00:00Z"),
    createdAt: new Date("2025-12-01T00:00:00Z"),
    managerCommission: {
      manager: "m1",
      rateType: "fixed",
      rateValue: 500,
      amount: 500,
      amountConfirmed: true,
      status: "pending",
      history: [
        {
          recordedAt: new Date("2026-01-05T10:00:00Z"),
          action: "recorded",
          rateType: "fixed",
          rateValue: 500,
          amount: 500,
          note: "Agreed fee",
        },
      ],
    },
    ...overrides,
  };
}

test("configured commission population excludes empty default objects", () => {
  const directWithHistory = {
    manager: null,
    ownerAdmin: null,
    managerCommission: {
      manager: null,
      rateType: "unconfirmed",
      amountConfirmed: false,
      history: [{ action: "configured" }],
    },
  };
  assert.equal(hasConfiguredCommission(directWithHistory), false);
  assert.equal(
    hasConfiguredCommission({ manager: "m1", managerCommission: { rateType: "unconfirmed", amountConfirmed: false, history: [] } }),
    false,
  );
  assert.equal(hasConfiguredCommission({ manager: "m1", managerCommission: { rateType: "fixed", amount: null, history: [] } }), true);
  assert.equal(hasConfiguredCommission({ manager: "m1", managerCommission: { rateType: "percentage", history: [] } }), true);
  assert.equal(
    hasConfiguredCommission({ manager: "m1", managerCommission: { rateType: "unconfirmed", amountConfirmed: true, history: [] } }),
    true,
  );
  assert.equal(
    hasConfiguredCommission({ manager: "m1", managerCommission: { rateType: "unconfirmed", amountConfirmed: false, history: [{ action: "configured" }] } }),
    true,
  );
  assert.ok(Array.isArray(CONFIGURED_COMMISSION_MATCH.$and));
  assert.equal(CONFIGURED_COMMISSION_MATCH.$and.length, 2);
  assert.equal(CONFIGURED_COMMISSION_MATCH.$and[0].$or.length, 3);
  assert.equal(CONFIGURED_COMMISSION_MATCH.$and[1].$or.length, 3);
  assert.deepEqual(buildManagerCommissionRows([directWithHistory]), []);
});

test("rows use canonical commission state for fixed, percentage, paid and explicit unconfirmed", () => {
  const fixed = makeProject();
  const percentage = makeProject({
    _id: "p2",
    projectName: "Beta Project",
    manager: { _id: "m2", name: "Manager Two" },
    managerCommission: {
      manager: "m2",
      rateType: "percentage",
      rateValue: 12.5,
      amount: null,
      amountConfirmed: false,
      status: "pending",
      history: [{ recordedAt: new Date("2026-02-01T10:00:00Z"), action: "configured", rateType: "percentage", rateValue: 12.5, amount: null }],
    },
  });
  const paid = makeProject({
    _id: "p3",
    projectName: "Gamma Project",
    managerCommission: {
      manager: "m1",
      rateType: "fixed",
      rateValue: 400,
      amount: 400,
      amountConfirmed: true,
      status: "paid",
      history: [{ recordedAt: new Date("2026-01-10T10:00:00Z"), action: "paid", rateType: "fixed", rateValue: 400, amount: 400 }],
    },
  });
  const explicitUnconfirmed = makeProject({
    _id: "p4",
    projectName: "Delta Project",
    manager: { _id: "m2", name: "Manager Two" },
    managerCommission: {
      manager: "m2",
      rateType: "unconfirmed",
      rateValue: null,
      amount: null,
      amountConfirmed: false,
      status: "pending",
      history: [{ recordedAt: new Date("2026-03-01T10:00:00Z"), action: "configured", rateType: "unconfirmed", rateValue: null, amount: null }],
    },
  });
  const emptyDefault = makeProject({
    _id: "p5",
    projectName: "Excluded Project",
    managerCommission: { manager: "m1", rateType: "unconfirmed", amount: null, amountConfirmed: false, status: "pending", history: [] },
  });

  const rows = buildManagerCommissionRows([fixed, percentage, paid, explicitUnconfirmed, emptyDefault]);
  assert.equal(rows.length, 4);
  const byId = Object.fromEntries(rows.map((row) => [row.projectId, row]));

  assert.equal(byId.p1.managerName, "Manager One");
  assert.equal(byId.p1.clientName, "Acme Client");
  assert.equal(byId.p1.rateType, "fixed");
  assert.equal(byId.p1.rateValue, 500);
  assert.equal(byId.p1.amount, 500);
  assert.equal(byId.p1.status, "pending");
  assert.equal(byId.p1.confirmed, true);
  assert.equal(byId.p1.historyCount, 1);
  assert.equal(byId.p1.history[0].note, "Agreed fee");

  assert.equal(byId.p2.status, "unconfirmed");
  assert.equal(byId.p2.confirmed, false);
  assert.equal(byId.p2.amount, null);
  assert.equal(byId.p2.rateType, "percentage");
  assert.equal(byId.p2.rateValue, 12.5);

  assert.equal(byId.p3.status, "paid");
  assert.equal(byId.p3.amount, 400);
  assert.equal(byId.p3.confirmed, true);

  assert.equal(byId.p4.status, "unconfirmed");
  assert.equal(byId.p4.amount, null);
  assert.equal(byId.p4.confirmed, false);
  assert.equal(byId.p5, undefined);
});

test("sorting is newest first by latest history timestamp with updatedAt fallback", () => {
  const older = makeProject({
    _id: "old",
    projectName: "Older",
    managerCommission: {
      manager: "m1",
      rateType: "fixed",
      rateValue: 100,
      amount: 100,
      amountConfirmed: true,
      status: "pending",
      history: [{ recordedAt: new Date("2026-01-01T00:00:00Z"), action: "recorded" }],
    },
  });
  const newer = makeProject({
    _id: "new",
    projectName: "Newer",
    updatedAt: new Date("2025-01-01T00:00:00Z"),
    managerCommission: {
      manager: "m1",
      rateType: "fixed",
      rateValue: 200,
      amount: 200,
      amountConfirmed: true,
      status: "pending",
      history: [{ recordedAt: new Date("2026-02-01T00:00:00Z"), action: "recorded" }],
    },
  });
  const noHistory = makeProject({
    _id: "fallback",
    projectName: "Fallback Updated",
    updatedAt: new Date("2026-01-15T00:00:00Z"),
    managerCommission: {
      manager: "m1",
      rateType: "percentage",
      rateValue: 5,
      amount: null,
      amountConfirmed: false,
      status: "pending",
      history: [],
    },
  });

  assert.equal(latestCommissionActivity(noHistory).toISOString(), "2026-01-15T00:00:00.000Z");
  const rows = buildManagerCommissionRows([older, noHistory, newer]);
  assert.deepEqual(rows.map((row) => row.projectId), ["new", "fallback", "old"]);
});

test("search, status and manager filters narrow rows", () => {
  const rows = buildManagerCommissionRows([
    makeProject({ _id: "a", projectName: "Alpha Design", clientRef: { name: "Acme Client" } }),
    makeProject({
      _id: "b",
      projectName: "Beta Video",
      clientRef: { name: "Beta Corp" },
      manager: { _id: "m2", name: "Manager Two" },
      managerCommission: {
        manager: "m2",
        rateType: "fixed",
        rateValue: 400,
        amount: 400,
        amountConfirmed: true,
        status: "paid",
        history: [{ recordedAt: new Date("2026-02-01T00:00:00Z"), action: "paid" }],
      },
    }),
    makeProject({
      _id: "c",
      projectName: "Gamma Percent",
      clientRef: { name: "Gamma LLC" },
      manager: { _id: "m2", name: "Manager Two" },
      managerCommission: {
        manager: "m2",
        rateType: "percentage",
        rateValue: 10,
        amount: null,
        amountConfirmed: false,
        status: "pending",
        history: [{ recordedAt: new Date("2026-03-01T00:00:00Z"), action: "configured" }],
      },
    }),
  ]);

  assert.deepEqual(filterManagerCommissionRows(rows, { search: "acme" }).map((r) => r.projectId), ["a"]);
  assert.deepEqual(filterManagerCommissionRows(rows, { search: "MANAGER TWO" }).map((r) => r.projectId), ["c", "b"]);
  assert.deepEqual(filterManagerCommissionRows(rows, { status: "pending" }).map((r) => r.projectId), ["a"]);
  assert.deepEqual(filterManagerCommissionRows(rows, { status: "paid" }).map((r) => r.projectId), ["b"]);
  assert.deepEqual(filterManagerCommissionRows(rows, { status: "all" }).map((r) => r.projectId), ["c", "b", "a"]);
  assert.deepEqual(filterManagerCommissionRows(rows, { status: "bogus" }).length, 3);
  assert.deepEqual(filterManagerCommissionRows(rows, { manager: "m2" }).map((r) => r.projectId), ["c", "b"]);
  assert.deepEqual(filterManagerCommissionRows(rows, { manager: "m1" }).map((r) => r.projectId), ["a"]);
  assert.deepEqual(getManagerFilterOptions(rows), [
    { id: "m1", name: "Manager One" },
    { id: "m2", name: "Manager Two" },
  ]);
});

test("summary counts all rows but only confirmed amounts contribute money", () => {
  const projects = [
    makeProject({ _id: "a" }),
    makeProject({
      _id: "b",
      managerCommission: {
        manager: "m1",
        rateType: "fixed",
        rateValue: 400,
        amount: 400,
        amountConfirmed: true,
        status: "paid",
        history: [{ recordedAt: new Date("2026-02-01T00:00:00Z"), action: "paid" }],
      },
    }),
    makeProject({
      _id: "c",
      managerCommission: {
        manager: "m1",
        rateType: "percentage",
        rateValue: 10,
        amount: null,
        amountConfirmed: false,
        status: "pending",
        history: [{ recordedAt: new Date("2026-03-01T00:00:00Z"), action: "configured" }],
      },
    }),
    makeProject({
      _id: "d",
      managerCommission: { manager: "m1", rateType: "unconfirmed", amountConfirmed: false, history: [] },
    }),
  ];
  const rows = buildManagerCommissionRows(projects);
  assert.deepEqual(summarizeManagerCommissionRows(rows), {
    totalCommissions: 3,
    pendingAmount: 500,
    paidAmount: 400,
    pendingCount: 2,
    paidCount: 1,
    unconfirmedCount: 1,
  });
  assert.deepEqual(getManagerCommissionSummary(projects), summarizeManagerCommissionRows(rows));

  const buckets = getManagerCommissionBuckets(projects);
  assert.equal(buckets.pendingCount, 2);
  assert.equal(buckets.paidCount, 1);
  assert.equal(buckets.pendingAmount, 500);
  assert.equal(buckets.paidAmount, 400);
  assert.equal(buckets.unconfirmedCount, 1);
  assert.deepEqual(buckets.pending.map((row) => row.projectId).sort(), ["a", "c"]);
  assert.deepEqual(buckets.paid.map((row) => row.projectId), ["b"]);

  const split = splitManagerCommissionRows(rows);
  assert.equal(split.pending.length, buckets.pending.length);
  assert.equal(split.paid.length, buckets.paid.length);
  assert.equal(split.pendingAmount, 500);
  assert.equal(split.paidAmount, 400);
});

test("analytics all-status paid commission includes non-completed owner projects and excludes manager leads", () => {
  const OWNER = "owner-1";
  const MANAGER = "manager-1";
  const completedOwner = makeProject({
    _id: "owner-completed",
    status: "completed",
    createdBy: OWNER,
    payment: { clientAmount: 1000, editorAmount: 300, editor: { status: "pending" } },
    managerCommission: {
      manager: "m1",
      rateType: "fixed",
      rateValue: 50,
      amount: 50,
      amountConfirmed: true,
      status: "paid",
      history: [{ recordedAt: new Date("2026-01-01T00:00:00Z"), action: "paid", amount: 50 }],
    },
  });
  const assignedOwner = makeProject({
    _id: "owner-assigned",
    status: "assigned",
    createdBy: OWNER,
    payment: { clientAmount: 1000, editorAmount: 300, editor: { status: "pending" } },
    managerCommission: {
      manager: "m1",
      rateType: "fixed",
      rateValue: 100,
      amount: 100,
      amountConfirmed: true,
      status: "paid",
      history: [{ recordedAt: new Date("2026-02-01T00:00:00Z"), action: "paid", amount: 100 }],
    },
  });
  const pendingOwner = makeProject({
    _id: "owner-pending",
    status: "assigned",
    createdBy: OWNER,
    managerCommission: {
      manager: "m1",
      rateType: "fixed",
      rateValue: 150,
      amount: 150,
      amountConfirmed: true,
      status: "pending",
      history: [{ recordedAt: new Date("2026-03-01T00:00:00Z"), action: "recorded", amount: 150 }],
    },
  });
  const unconfirmedOwner = makeProject({
    _id: "owner-unconfirmed",
    status: "assigned",
    createdBy: OWNER,
    managerCommission: { rateType: "percentage", rateValue: 10, amountConfirmed: false, status: "paid" },
  });
  const managerLeadPaid = makeProject({
    _id: "manager-lead",
    status: "completed",
    createdBy: MANAGER,
    payment: { clientAmount: 88888, editorAmount: 5555, editor: { status: "pending" } },
    managerCommission: {
      manager: MANAGER,
      rateType: "fixed",
      rateValue: 777,
      amount: 777,
      amountConfirmed: true,
      status: "paid",
      history: [{ recordedAt: new Date("2026-04-01T00:00:00Z"), action: "paid", amount: 777 }],
    },
  });

  const split = splitOwnerAnalyticsProjects(
    [completedOwner, assignedOwner, pendingOwner, unconfirmedOwner, managerLeadPaid],
    { ownerIds: [OWNER], managerIds: [MANAGER] },
  );
  assert.deepEqual(split.ownerCreated.map((p) => p._id), [
    "owner-completed",
    "owner-assigned",
    "owner-pending",
    "owner-unconfirmed",
  ]);
  assert.deepEqual(split.managerCreated.map((p) => p._id), ["manager-lead"]);

  const ownerBuckets = getManagerCommissionBuckets(split.ownerCreated);
  assert.equal(ownerBuckets.paidCount, 2);
  assert.equal(ownerBuckets.paidAmount, 150); // completed 50 + assigned 100; pending/unconfirmed excluded
  assert.equal(ownerBuckets.pendingAmount, 150);

  const completedSummary = computeFinancialSummary(split.ownerCreated);
  assert.equal(completedSummary.totalClientAmount, 1000);
  assert.equal(completedSummary.totalEditorAmount, 300);
  assert.equal(completedSummary.totalManagerCommission, 50);
  assert.equal(completedSummary.totalProfit, 650);
  const analyticsProfit = completedSummary.totalClientAmount - completedSummary.totalEditorAmount - ownerBuckets.paidAmount;
  assert.equal(analyticsProfit, 550);
  assert.equal(analyticsProfit, completedSummary.totalProfit - 100);
});
