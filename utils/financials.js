import {
  computeFinancialSummary,
  getClientAmount,
  getEditorAmount,
  isPayoutPaid,
} from "./workflow.js";

// ---------------------------------------------------------------------------
// Payment responsibility policy (Phase 3)
// ---------------------------------------------------------------------------

export function getResponsiblePayer(project) {
  return project?.payment?.editor?.responsiblePayer === "manager" ? "manager" : "owner";
}

// The assigned Manager is the manager attribution on the project. Legacy
// projects fall back to ownerAdmin so historical records keep their meaning.
export function getResponsibleManagerId(project) {
  return (
    project?.payment?.editor?.responsibleManager ||
    project?.manager ||
    project?.ownerAdmin ||
    null
  );
}

export const OWNER_OVERRIDE_NOTE = "Payment made by Owner.";

// Pure authorization decision for marking an Editor payment as paid.
// - Owner responsible: only the Owner may pay.
// - Manager responsible: only that assigned Manager or the Owner may pay.
// - Other Managers/Admins are always rejected.
export function evaluateEditorPaymentPermission(user, project) {
  if (!user) {
    return { allowed: false, status: 401, error: "Authentication required." };
  }
  if (user.role !== "owner" && user.role !== "admin") {
    return {
      allowed: false,
      status: 403,
      error: "Only the Owner or the assigned Manager can mark an Editor payment.",
    };
  }
  if (isPayoutPaid(project, "editor")) {
    return { allowed: false, status: 409, error: "Payment to Editor already completed." };
  }
  if (project?.status !== "completed") {
    return {
      allowed: false,
      status: 400,
      error: "Only completed projects can receive payment.",
    };
  }

  const responsiblePayer = getResponsiblePayer(project);
  const managerId = getResponsibleManagerId(project);

  if (user.role === "owner") {
    const override = responsiblePayer === "manager";
    return {
      allowed: true,
      actualPayer: "owner",
      override,
      responsiblePayer,
      requiredNote: override ? OWNER_OVERRIDE_NOTE : "",
    };
  }

  if (responsiblePayer !== "manager") {
    return {
      allowed: false,
      status: 403,
      error: "This Editor payment is the Owner's responsibility.",
    };
  }
  if (!managerId || String(managerId) !== String(user._id)) {
    return {
      allowed: false,
      status: 403,
      error: "Only the assigned Manager can mark this Editor payment.",
    };
  }

  return {
    allowed: true,
    actualPayer: "manager",
    override: false,
    responsiblePayer,
    requiredNote: "",
  };
}

// ---------------------------------------------------------------------------
// Financial aggregation (Phase 4). One source of truth for every dashboard.
// Amounts are only ever read through the existing helpers, so the preserved
// Profit formula (Client Amount - Editor Amount) does not drift.
// ---------------------------------------------------------------------------

function safeAmount(value) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

function personId(ref) {
  return ref?._id || ref || null;
}

function personName(ref, fallback = "") {
  if (ref && typeof ref === "object" && ref.name) return ref.name;
  return fallback;
}

function projectClientName(project) {
  return project?.clientRef?.name || project?.client?.name || project?.clientName || "";
}

export function getCommissionState(project) {
  const commission = project?.managerCommission || {};
  const managerId = personId(commission.manager) || personId(project?.manager) || personId(project?.ownerAdmin);
  const rawAmount = commission.amount;
  const confirmed =
    commission.amountConfirmed === true &&
    rawAmount !== null &&
    rawAmount !== undefined &&
    Number.isFinite(Number(rawAmount)) &&
    Number(rawAmount) >= 0;

  const amount = confirmed ? Number(rawAmount) : null;
  const paid = confirmed && commission.status === "paid";

  return {
    managerId,
    rateType: commission.rateType || "unconfirmed",
    rateValue: commission.rateValue ?? null,
    confirmed,
    amount,
    paid,
    paidAt: commission.paidAt || null,
    pending: confirmed ? (paid ? 0 : amount) : null,
    status: confirmed ? (paid ? "paid" : "pending") : "unconfirmed",
    note: commission.note || "",
    reason: confirmed ? null : "Commission calculation method not confirmed",
  };
}

export function buildEditorPaymentSummary(projects) {
  const completed = (projects || []).filter((p) => p.status === "completed");
  const rows = [];
  const byEditor = new Map();

  let totalPayable = 0;
  let totalPaid = 0;

  for (const project of completed) {
    const amount = safeAmount(getEditorAmount(project));
    const paid = isPayoutPaid(project, "editor");
    const editorRef = project.assignedEditor;
    const editorKey = String(personId(editorRef) || "unassigned");
    const editorName = personName(editorRef, "Unassigned");

    totalPayable += amount;
    if (paid) totalPaid += amount;

    const row = {
      projectId: String(project._id),
      projectName: project.projectName || "",
      clientName: projectClientName(project),
      editorId: personId(editorRef),
      editorName,
      amount,
      status: paid ? "paid" : "pending",
      paidAt: project.payment?.editor?.paidAt || null,
      responsiblePayer: getResponsiblePayer(project),
      responsibleManagerId: getResponsibleManagerId(project),
      responsibleManagerName: personName(project.manager || project.ownerAdmin, ""),
      actualPayer: project.payment?.editor?.actualPayer || null,
      paidByName: personName(project.payment?.editor?.paidBy, ""),
      note: project.payment?.editor?.note || "",
    };
    rows.push(row);

    if (!byEditor.has(editorKey)) {
      byEditor.set(editorKey, {
        editorId: personId(editorRef),
        editorName,
        payable: 0,
        paid: 0,
        pending: 0,
        projectCount: 0,
      });
    }
    const bucket = byEditor.get(editorKey);
    bucket.payable += amount;
    bucket.projectCount += 1;
    if (paid) bucket.paid += amount;
    else bucket.pending += amount;
  }

  const totalPending = totalPayable - totalPaid;

  return {
    totalPayable,
    totalPaid,
    totalPending,
    outstanding: totalPending,
    projectCount: completed.length,
    rows,
    byEditor: Array.from(byEditor.values()).sort((a, b) => b.pending - a.pending),
  };
}

export function buildCommissionSummary(projects) {
  const rows = [];
  const byManager = new Map();
  let totalEarned = 0;
  let totalPaid = 0;
  let confirmedCount = 0;

  for (const project of projects || []) {
    const state = getCommissionState(project);
    const hasAttribution = Boolean(state.managerId || project?.managerCommission?.manager);
    if (!hasAttribution) continue;

    const managerRef = project.managerCommission?.manager || project.manager || project.ownerAdmin;
    const managerName = personName(managerRef, "Unassigned Manager");
    const managerKey = String(state.managerId || managerName);

    if (!byManager.has(managerKey)) {
      byManager.set(managerKey, {
        managerId: state.managerId,
        managerName,
        earned: 0,
        paid: 0,
        pending: 0,
        confirmedProjects: 0,
        unconfirmedProjects: 0,
      });
    }
    const bucket = byManager.get(managerKey);

    if (!state.confirmed) {
      bucket.unconfirmedProjects += 1;
      rows.push({
        projectId: String(project._id),
        projectName: project.projectName || "",
        managerId: state.managerId,
        managerName,
        rateType: state.rateType,
        rateValue: state.rateValue,
        amount: null,
        status: "unconfirmed",
        paidAt: null,
        note: state.note,
        reason: state.reason,
      });
      continue;
    }

    confirmedCount += 1;
    bucket.confirmedProjects += 1;
    bucket.earned += state.amount;
    totalEarned += state.amount;
    if (state.paid) {
      bucket.paid += state.amount;
      totalPaid += state.amount;
    } else {
      bucket.pending += state.amount;
    }

    rows.push({
      projectId: String(project._id),
      projectName: project.projectName || "",
      managerId: state.managerId,
      managerName,
      rateType: state.rateType,
      rateValue: state.rateValue,
      amount: state.amount,
      status: state.status,
      paidAt: state.paidAt,
      note: state.note,
      reason: null,
    });
  }

  return {
    totalEarned,
    totalPaid,
    totalPending: totalEarned - totalPaid,
    outstanding: totalEarned - totalPaid,
    confirmedCount,
    unconfirmedCount: rows.filter((r) => r.status === "unconfirmed").length,
    isCalculated: confirmedCount > 0,
    rows,
    byManager: Array.from(byManager.values()).sort((a, b) => b.earned - a.earned),
  };
}

export function buildWorkSummary(projects) {
  const editors = new Map();
  const managers = new Map();
  const assignments = [];

  const editorBucket = (ref) => {
    const key = String(personId(ref) || "unassigned");
    if (!editors.has(key)) {
      editors.set(key, {
        editorId: personId(ref),
        editorName: personName(ref, "Unassigned"),
        assignedCount: 0,
        completedCount: 0,
        activeCount: 0,
      });
    }
    return editors.get(key);
  };

  const managerBucket = (ref) => {
    const key = String(personId(ref) || "unassigned");
    if (!managers.has(key)) {
      managers.set(key, {
        managerId: personId(ref),
        managerName: personName(ref, "Unassigned Manager"),
        projectCount: 0,
        completedCount: 0,
      });
    }
    return managers.get(key);
  };

  for (const project of projects || []) {
    const editor = editorBucket(project.assignedEditor);
    editor.assignedCount += 1;
    if (project.status === "completed") editor.completedCount += 1;
    else if (["assigned", "ongoing", "submitted"].includes(project.status)) editor.activeCount += 1;

    const managerRef = project.manager || project.ownerAdmin;
    if (managerRef) {
      const manager = managerBucket(managerRef);
      manager.projectCount += 1;
      if (project.status === "completed") manager.completedCount += 1;
    }

    assignments.push({
      projectId: String(project._id),
      projectName: project.projectName || "",
      clientName: projectClientName(project),
      editorId: personId(project.assignedEditor),
      editorName: personName(project.assignedEditor, "Unassigned"),
      managerId: personId(managerRef),
      managerName: managerRef ? personName(managerRef, "Unassigned Manager") : "No Manager attributed",
      status: project.status || "",
      editorAmount: safeAmount(getEditorAmount(project)),
      editorPaymentStatus: isPayoutPaid(project, "editor") ? "paid" : "pending",
    });
  }

  return {
    editors: Array.from(editors.values()).sort((a, b) => b.completedCount - a.completedCount),
    managers: Array.from(managers.values()).sort((a, b) => b.projectCount - a.projectCount),
    assignments,
  };
}

export function buildFinancialDashboard(projects) {
  const editorPayments = buildEditorPaymentSummary(projects);
  const commissions = buildCommissionSummary(projects);
  const work = buildWorkSummary(projects);
  const completed = (projects || []).filter((p) => p.status === "completed");
  const core = computeFinancialSummary(completed);

  const projectRows = completed.map((project) => {
    const clientAmount = safeAmount(getClientAmount(project));
    const editorAmount = safeAmount(getEditorAmount(project));
    return {
      projectId: String(project._id),
      projectName: project.projectName || "",
      clientName: projectClientName(project),
      clientAmount,
      editorAmount,
      profit: clientAmount - editorAmount,
      editorPaymentStatus: isPayoutPaid(project, "editor") ? "paid" : "pending",
    };
  });

  return {
    totals: {
      revenue: core.totalClientAmount,
      editorCost: core.totalEditorAmount,
      profit: core.totalProfit,
      completedCount: core.completedCount,
    },
    editorPayments,
    commissions,
    work,
    projectRows,
  };
}
