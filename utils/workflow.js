import { Project } from "../models/Project.js";
import { getPaidCommissionAmount } from "./commissionState.js";
import { createNotification, broadcastDashboardUpdate } from "./notifications.js";

const STATUSES = [
  "pending_assignment",
  "assigned",
  "ongoing",
  "submitted",
  "completed",
];

const TRANSITIONS = {
  pending_assignment: ["assigned"],
  assigned: ["ongoing", "pending_assignment"],
  ongoing: ["submitted"],
  submitted: ["ongoing", "completed"],
  completed: ["ongoing"],
};

const BADGE_COLORS = {
  pending_assignment: "pending",
  assigned: "info",
  ongoing: "warning",
  submitted: "ok",
  completed: "ok",
};

const DASHBOARD_GROUPS = {
  pending_assignment: "unassigned",
  assigned: "active",
  ongoing: "active",
  submitted: "review",
  completed: "completed",
};

const TIMELINE_ACTIONS = {
  pending_assignment: "Project Created",
  assigned: "Assigned",
  ongoing: "Accepted",
  submitted: "Submission Uploaded",
  ongoing__from_submitted: "Feedback Added",
  ongoing__from_completed: "Reopened",
  completed: "Completed",
};

export function isValidStatus(status) {
  return STATUSES.includes(status);
}

export function getAllowedTransitions(status) {
  return TRANSITIONS[status] || [];
}

export function canTransition(fromStatus, toStatus) {
  const allowed = getAllowedTransitions(fromStatus);
  return allowed.includes(toStatus);
}

export function getBadgeColor(status) {
  return BADGE_COLORS[status] || "muted";
}

export function getDashboardGroup(status) {
  return DASHBOARD_GROUPS[status] || "other";
}

export function getTimelineAction(fromStatus, toStatus) {
  const key = `${toStatus}__from_${fromStatus}`;
  if (TIMELINE_ACTIONS[key]) return TIMELINE_ACTIONS[key];
  if (TIMELINE_ACTIONS[toStatus]) return TIMELINE_ACTIONS[toStatus];
  return "Updated";
}

export function formatStatus(status) {
  const labels = {
    pending_assignment: "Pending Assignment",
    assigned: "Assigned",
    ongoing: "Ongoing",
    submitted: "Submitted",
    completed: "Completed",
  };
  return labels[status] || status;
}

export function getEditorAmount(project) {
  return Number(project?.editorAmount || project?.payment?.editorAmount || 0);
}

export function getClientAmount(project) {
  return Number(project?.payment?.clientAmount || project?.payment?.amount || 0);
}

export function getProfit(project) {
  return getClientAmount(project) - getEditorAmount(project) - getPaidCommissionAmount(project);
}

export function isPayoutPaid(project, who) {
  return project?.payment?.[who]?.status === "paid";
}

export function computeFinancialSummary(projects) {
  let totalClientAmount = 0;
  let totalEditorAmount = 0;
  let totalManagerCommission = 0;
  let pendingPayment = 0;
  let paymentMade = 0;
  let totalPaid = 0;
  let completedCount = 0;
  for (const p of projects) {
    if (p.status !== "completed") continue;
    completedCount++;
    const clientAmount = getClientAmount(p);
    const editorAmount = getEditorAmount(p);
    totalClientAmount += clientAmount;
    totalEditorAmount += editorAmount;
    totalManagerCommission += getPaidCommissionAmount(p);
    if (isPayoutPaid(p, "editor")) {
      paymentMade += editorAmount;
      totalPaid++;
    } else {
      pendingPayment += editorAmount;
    }
  }
  return {
    totalClientAmount,
    totalEditorAmount,
    totalManagerCommission,
    totalProfit: totalClientAmount - totalEditorAmount - totalManagerCommission,
    completedCount,
    pendingPayment,
    paymentMade,
    totalPaid,
  };
}

export function setEditorAmount(project, amount) {
  const value = Number(amount);
  const safe = isNaN(value) || value < 0 ? 0 : value;
  project.editorAmount = safe;
  if (project.payment) {
    project.payment.editorAmount = safe;
  }
  return safe;
}

function emptyDashboardCounts() {
  return {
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
}

function accumulateStatusCount(counts, status, amount) {
  const group = getDashboardGroup(status);
  if (counts[group] !== undefined) counts[group] += amount;
  counts.total += amount;
}

// Counted by MongoDB so callers never load every project document just to size
// the workflow buckets. Bucket definitions stay in DASHBOARD_GROUPS.
export async function getDashboardCounts(ProjectModel, filter = {}) {
  const rows = await ProjectModel.aggregate([
    { $match: filter },
    { $group: { _id: "$status", count: { $sum: 1 } } },
  ]);

  const counts = emptyDashboardCounts();
  for (const row of rows) accumulateStatusCount(counts, row._id, row.count);
  return counts;
}

// One pass over projects for every counter the admin dashboard shows. The
// predicates are the same ones the previous per-metric countDocuments calls
// used, so the numbers are identical while the round trips are not.
export async function getDashboardSnapshot(ProjectModel, { istStart, now, withFinancials = false }) {
  const [snapshot] = await ProjectModel.aggregate([
    {
      $facet: {
        byStatus: [
    {
      $group: {
        _id: "$status",
        count: { $sum: 1 },
        // $type guards keep aggregation comparison semantics identical to the
        // query semantics they replace: a missing date is neither "today" nor
        // "overdue", exactly as $gte/$lt in a find() never match missing.
        today: {
          $sum: {
            $cond: [
              { $and: [{ $eq: [{ $type: "$createdAt" }, "date"] }, { $gte: ["$createdAt", istStart] }] },
              1,
              0,
            ],
          },
        },
        overdue: {
          $sum: {
            $cond: [
              {
                $and: [
                  { $eq: [{ $type: "$dueDate" }, "date"] },
                  { $lt: ["$dueDate", now] },
                ],
              },
              1,
              0,
            ],
          },
        },
        editorPending: { $sum: { $cond: [{ $eq: ["$payment.editor.status", "pending"] }, 1, 0] } },
        editorPaid: { $sum: { $cond: [{ $eq: ["$payment.editor.status", "paid"] }, 1, 0] } },
      },
    },
        ],
        // Only the fields computeFinancialSummary reads, so the dashboard never
        // ships whole project documents for a money total.
        financials: withFinancials
          ? [{ $match: { status: "completed" } }, { $project: { editorAmount: 1, payment: 1, managerCommission: 1 } }]
          : [],
      },
    },
  ]);
  const rows = snapshot.byStatus;

  const counts = emptyDashboardCounts();
  const byStatus = {};
  let projectsToday = 0;
  let overdueProjects = 0;
  let waitingPayment = 0;
  let paid = 0;

  for (const row of rows) {
    accumulateStatusCount(counts, row._id, row.count);
    byStatus[row._id] = row.count;
    projectsToday += row.today;
    // The overdue query excluded completed projects and nothing else.
    if (row._id !== "completed") overdueProjects += row.overdue;
    if (row._id === "completed") {
      waitingPayment += row.editorPending;
      paid += row.editorPaid;
    }
  }

  return { counts, byStatus, projectsToday, overdueProjects, waitingPayment, paid, financials: snapshot.financials || [] };
}

// The dashboard's three project lists in one round trip: recent projects, the
// next deadlines, and the latest activity entries.
export async function getDashboardLists(ProjectModel, { now }) {
  const editorLookup = {
    $lookup: {
      from: "users",
      localField: "assignedEditor",
      foreignField: "_id",
      as: "__editor",
      pipeline: [{ $project: { name: 1, email: 1 } }],
    },
  };
  const clientLookup = {
    $lookup: {
      from: "clients",
      localField: "clientRef",
      foreignField: "_id",
      as: "__client",
      pipeline: [{ $project: { name: 1 } }],
    },
  };
  const resolveRefs = [
    editorLookup,
    clientLookup,
    { $addFields: { assignedEditor: { $first: "$__editor" }, clientRef: { $first: "$__client" } } },
    { $unset: ["__editor", "__client"] },
  ];

  const [lists] = await ProjectModel.aggregate([
    {
      $facet: {
        topProjects: [
          { $sort: { priority: -1, createdAt: -1, _id: -1 } },
          { $limit: 10 },
          ...resolveRefs,
        ],
        upcomingDeadlines: [
          { $match: { dueDate: { $gte: now, $ne: null }, status: { $nin: ["completed"] } } },
          { $sort: { dueDate: 1, _id: 1 } },
          { $limit: 5 },
          ...resolveRefs,
        ],
        recentActivity: [
          { $unwind: "$activityTimeline" },
          { $sort: { "activityTimeline.createdAt": -1 } },
          { $limit: 8 },
          {
            $project: {
              _id: 0,
              projectId: "$_id",
              projectName: 1,
              action: "$activityTimeline.action",
              userName: "$activityTimeline.userName",
              previousStatus: "$activityTimeline.previousStatus",
              newStatus: "$activityTimeline.newStatus",
              notes: "$activityTimeline.notes",
              createdAt: "$activityTimeline.createdAt",
            },
          },
        ],
      },
    },
  ]);

  return lists;
}

// Per-editor workload in two passes instead of four queries per editor.
// Returns a Map keyed by editor id; callers attach the rows to their editor list.
export async function getEditorWorkload(ProjectModel, { now }) {
  const [facets] = await ProjectModel.aggregate([
    { $match: { assignedEditor: { $ne: null } } },
    {
      $facet: {
        workload: [
          {
            $group: {
              _id: "$assignedEditor",
              activeCount: {
                $sum: { $cond: [{ $in: ["$status", ["assigned", "ongoing"]] }, 1, 0] },
              },
              workingCount: { $sum: { $cond: [{ $eq: ["$status", "ongoing"] }, 1, 0] } },
              pendingPayment: {
                $sum: {
                  $cond: [
                    { $and: [{ $eq: ["$status", "completed"] }, { $eq: ["$payment.editor.status", "pending"] }] },
                    1,
                    0,
                  ],
                },
              },
            },
          },
        ],
        deadlines: [
          { $match: { dueDate: { $gte: now, $ne: null }, status: { $nin: ["completed"] } } },
          { $sort: { dueDate: 1 } },
          {
            $group: {
              _id: "$assignedEditor",
              dueDate: { $first: "$dueDate" },
              projectName: { $first: "$projectName" },
            },
          },
        ],
      },
    },
  ]);

  const workload = new Map();
  for (const row of facets.workload) {
    workload.set(String(row._id), {
      activeCount: row.activeCount,
      workingCount: row.workingCount,
      pendingPayment: row.pendingPayment,
      upcomingDeadline: null,
    });
  }
  for (const row of facets.deadlines) {
    const entry = workload.get(String(row._id));
    if (entry) entry.upcomingDeadline = { dueDate: row.dueDate, projectName: row.projectName };
  }
  return workload;
}

// Only the fields computeFinancialSummary reads, so the existing (bit-exact)
// money maths is reused without shipping whole project documents.
export async function loadFinancialInputs(ProjectModel, filter = {}) {
  return ProjectModel.find({ ...filter, status: "completed" })
    .select("status editorAmount payment managerCommission createdBy manager ownerAdmin")
    .lean();
}

// Commission inputs across ALL project statuses (paid manager commissions are
// an outflow regardless of whether the project is completed yet).
export async function loadManagerCommissionInputs(ProjectModel, filter = {}) {
  return ProjectModel.find(filter)
    .select("status createdBy projectName client clientRef manager ownerAdmin managerCommission updatedAt createdAt")
    .lean();
}

export async function updateEditorAvailability(editorId, UserModel, ProjectModel) {
  if (!editorId || !UserModel || !ProjectModel) return;

  const editor = await UserModel.findById(editorId);
  if (!editor) return;

  // Availability is a manual "leave" signal only: never auto-set "busy" from
  // project count. Demote any stale auto-"busy" back to "available".
  if (editor.availability === "busy") {
    editor.availability = "available";
    await editor.save();
  }
}

export async function markPayoutPaid(project, user, who, options = {}) {
  if (who !== "admin" && who !== "editor") {
    return { ok: false, status: 400, error: "Invalid payment target." };
  }
  if (project.status !== "completed") {
    return { ok: false, status: 400, error: "Only completed projects can receive payment." };
  }
  if (isPayoutPaid(project, who)) {
    return {
      ok: false,
      status: 409,
      error: `Payment to ${who === "admin" ? "Admin" : "Editor"} already completed.`,
    };
  }

  const paidAmount = getEditorAmount(project);
  if (!Number.isFinite(paidAmount) || paidAmount < 0) {
    return { ok: false, status: 400, error: "Invalid payment amount." };
  }

  const label = who === "admin" ? "Admin" : "Editor";
  const now = new Date();
  const actualPayer = who === "editor" ? (options.actualPayer || "owner") : null;
  const note = who === "editor" ? String(options.note || "").trim() : "";

  const set = {
    [`payment.${who}.status`]: "paid",
    [`payment.${who}.paidAt`]: now,
    [`payment.${who}.paidBy`]: user._id,
  };
  const push = {
    activityTimeline: {
      action: `Payment made to ${label}`,
      user: user._id,
      userName: user.name,
      previousStatus: project.status,
      newStatus: project.status,
      notes: `Payment of ₹${paidAmount} marked as paid to ${label}`,
    },
  };

  if (who === "editor") {
    set["payment.editor.actualPayer"] = actualPayer;
    set["payment.editor.note"] = note;
    push["payment.editor.history"] = {
      amount: paidAmount,
      action: "paid",
      actualPayer,
      note,
      recordedBy: user._id,
      recordedAt: now,
    };
  }

  // Conditional update closes the double-payment race: only the first request
  // that observes a non-paid payout can transition it. A concurrent second
  // request matches no document and is reported as already completed.
  const updated = await Project.findOneAndUpdate(
    {
      _id: project._id,
      status: "completed",
      [`payment.${who}.status`]: { $ne: "paid" },
    },
    { $set: set, $push: push },
    { new: true, runValidators: true },
  );

  if (!updated) {
    return {
      ok: false,
      status: 409,
      error: `Payment to ${label} already completed.`,
    };
  }

  await broadcastDashboardUpdate(updated);

  if (who === "editor") {
    await createNotification({
      recipientRole: "editor",
      project: updated._id,
      title: `Payment completed: "${updated.projectName}"`,
      message: `Payment of ₹${paidAmount} has been processed.`,
      type: "payment_done",
      actionUrl: `/editor/projects/${updated._id}`,
    });
  }

  return { ok: true, project: updated };
}

export function computeEditorPayments(editors, completedProjects) {
  const rows = editors.map((e) => ({
    editorId: e._id,
    name: e.name,
    upiId: e.upiId || "",
    availability: e.availability,
    isActive: e.isActive,
    completedCount: 0,
    pendingCount: 0,
    pendingAmount: 0,
    pendingProjects: [],
    lastPaidAt: null,
  }));
  const index = new Map(rows.map((r) => [String(r.editorId), r]));

  for (const p of completedProjects) {
    const row = index.get(String(p.assignedEditor?._id || p.assignedEditor));
    if (!row) continue;
    row.completedCount++;
    if (isPayoutPaid(p, "editor")) {
      if (p.payment.editor.paidAt && (!row.lastPaidAt || p.payment.editor.paidAt > row.lastPaidAt)) {
        row.lastPaidAt = p.payment.editor.paidAt;
      }
      continue;
    }
    const amount = getEditorAmount(p);
    row.pendingCount++;
    row.pendingAmount += amount;
    row.pendingProjects.push({
      _id: p._id,
      projectName: p.projectName,
      editorAmount: amount,
      clientName: p.clientRef?.name || p.client?.name || "",
      completedAt: p.completedAt || null,
    });
  }

  return rows;
}


