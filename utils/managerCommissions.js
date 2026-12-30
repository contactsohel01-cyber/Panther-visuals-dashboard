import { getCommissionState } from "./commissionState.js";

// Explicitly configured commissions only: empty default managerCommission
// objects (rateType "unconfirmed", no confirmed amount, no history) are excluded.
export const CONFIGURED_COMMISSION_MATCH = {
  $and: [
    {
      $or: [
        { manager: { $ne: null } },
        { ownerAdmin: { $ne: null } },
        { "managerCommission.manager": { $ne: null } },
      ],
    },
    {
      $or: [
        { "managerCommission.rateType": { $in: ["fixed", "percentage"] } },
        { "managerCommission.amountConfirmed": true },
        { "managerCommission.history.0": { $exists: true } },
      ],
    },
  ],
};

export function hasConfiguredCommission(project) {
  const activeManager = project?.manager || project?.ownerAdmin || project?.managerCommission?.manager;
  if (!activeManager) return false;
  const mc = project?.managerCommission || {};
  return (
    mc.rateType === "fixed" ||
    mc.rateType === "percentage" ||
    mc.amountConfirmed === true ||
    (Array.isArray(mc.history) && mc.history.length > 0)
  );
}

function toDate(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function refId(ref) {
  if (ref && typeof ref === "object") return ref._id ?? ref.id ?? null;
  return ref ?? null;
}

function refName(ref) {
  if (ref && typeof ref === "object" && ref.name) return ref.name;
  return "";
}

export function latestCommissionActivity(project) {
  let latest = null;
  for (const entry of project?.managerCommission?.history || []) {
    const date = toDate(entry?.recordedAt);
    if (date && (!latest || date > latest)) latest = date;
  }
  return latest || toDate(project?.updatedAt) || toDate(project?.createdAt) || null;
}

export function sortManagerCommissionRows(rows) {
  const time = (value) => {
    const date = toDate(value);
    return date ? date.getTime() : 0;
  };
  return [...(rows || [])].sort(
    (a, b) =>
      time(b.lastUpdated) - time(a.lastUpdated) ||
      String(a.projectName || "").localeCompare(String(b.projectName || "")) ||
      String(a.projectId || "").localeCompare(String(b.projectId || "")),
  );
}

export function buildManagerCommissionRows(projects) {
  const rows = [];
  for (const project of projects || []) {
    if (!hasConfiguredCommission(project)) continue;

    const state = getCommissionState(project);
    const managerCandidates = [project.manager, project.ownerAdmin, project.managerCommission?.manager];
    const managerRef =
      managerCandidates.find((ref) => ref && typeof ref === "object" && ref.name) ||
      managerCandidates.find(Boolean) ||
      null;
    const managerId = refId(managerRef) || state.managerId || null;
    const history = (project.managerCommission?.history || []).map((entry) => ({
      recordedAt: entry?.recordedAt || null,
      action: entry?.action || "",
      rateType: entry?.rateType || "",
      rateValue: entry?.rateValue ?? null,
      amount: entry?.amount ?? null,
      note: entry?.note || "",
    }));
    const status = !state.confirmed ? "unconfirmed" : state.paid ? "paid" : "pending";

    rows.push({
      projectId: String(project._id || ""),
      projectName: project.projectName || "",
      clientName: project.clientRef?.name || project.client?.name || project.clientName || "—",
      managerId: managerId ? String(managerId) : null,
      managerName: refName(managerRef) || "Unassigned Manager",
      rateType: state.rateType || "unconfirmed",
      rateValue: state.rateValue ?? null,
      amount: state.confirmed ? state.amount : null,
      status,
      confirmed: state.confirmed,
      paid: state.confirmed && state.paid,
      paidAt: state.paidAt || null,
      note: state.note || "",
      historyCount: history.length,
      history,
      lastUpdated: latestCommissionActivity(project),
    });
  }
  return sortManagerCommissionRows(rows);
}

export function filterManagerCommissionRows(rows, { search = "", status = "all", manager = "" } = {}) {
  const q = String(search || "").trim().toLowerCase();
  const statusFilter = ["pending", "paid"].includes(status) ? status : "all";
  const managerFilter = String(manager || "").trim();

  return (rows || []).filter((row) => {
    if (q) {
      const haystack = [row.projectName, row.clientName, row.managerName]
        .map((value) => String(value || "").toLowerCase())
        .join(" ");
      if (!haystack.includes(q)) return false;
    }
    if (statusFilter === "pending" && row.status !== "pending") return false;
    if (statusFilter === "paid" && row.status !== "paid") return false;
    if (managerFilter) {
      if (managerFilter === "unassigned") {
        if (row.managerId) return false;
      } else if (String(row.managerId || "") !== managerFilter) {
        return false;
      }
    }
    return true;
  });
}

export function getManagerFilterOptions(rows) {
  const seen = new Map();
  for (const row of rows || []) {
    const id = row.managerId ? String(row.managerId) : "unassigned";
    if (!seen.has(id)) {
      seen.set(id, { id, name: row.managerName || "Unassigned Manager" });
    }
  }
  return Array.from(seen.values()).sort((a, b) => a.name.localeCompare(b.name));
}

export function splitManagerCommissionRows(rows) {
  const list = rows || [];
  const pending = list.filter((row) => row.status !== "paid");
  const paid = list.filter((row) => row.status === "paid");
  const amountOf = (row) => {
    if (!row.confirmed) return 0;
    return Number.isFinite(Number(row.amount)) ? Number(row.amount) : 0;
  };
  return {
    rows: list,
    pending,
    paid,
    pendingCount: pending.length,
    paidCount: paid.length,
    pendingAmount: pending.reduce((sum, row) => sum + amountOf(row), 0),
    paidAmount: paid.reduce((sum, row) => sum + amountOf(row), 0),
    unconfirmedCount: list.filter((row) => !row.confirmed).length,
  };
}

export function getManagerCommissionBuckets(projects) {
  return splitManagerCommissionRows(buildManagerCommissionRows(projects));
}

export function summarizeManagerCommissionRows(rows) {
  const buckets = splitManagerCommissionRows(rows);
  return {
    totalCommissions: buckets.rows.length,
    pendingAmount: buckets.pendingAmount,
    paidAmount: buckets.paidAmount,
    pendingCount: buckets.pendingCount,
    paidCount: buckets.paidCount,
    unconfirmedCount: buckets.unconfirmedCount,
  };
}

export function getManagerCommissionSummary(projects) {
  return summarizeManagerCommissionRows(buildManagerCommissionRows(projects));
}
