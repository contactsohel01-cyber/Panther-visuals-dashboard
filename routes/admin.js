import express from "express";
import bcrypt from "bcryptjs";
import mongoose from "mongoose";

import { Project } from "../models/Project.js";
import { Client } from "../models/Client.js";
import { User } from "../models/User.js";
import { Notification } from "../models/Notification.js";
import { Tutorial } from "../models/Tutorial.js";
import { getDashboardCounts, getDashboardSnapshot, getDashboardLists, getEditorWorkload, loadFinancialInputs, formatStatus, getBadgeColor, updateEditorAvailability, setEditorAmount, markPayoutPaid, isPayoutPaid, computeEditorPayments, getEditorAmount, getClientAmount, getProfit, computeFinancialSummary } from "../utils/workflow.js";
import { notifyProjectAssigned, broadcastDashboardUpdate, broadcastProjectCounts } from "../utils/notifications.js";
import { requireDb } from "../middleware/requireDb.js";
import { requireAuth, requireAdmin, requireOwner } from "../middleware/auth.js";
import { normalizeQuery, normalizeField, startOfIstDay, normalizeTutorialInput, parsePage, paginate, escapeRegex, pageHref } from "../utils/admin.js";
import { serializeBankDetailsForDisplay } from "../utils/bankDetails.js";
import {
  evaluateEditorPaymentPermission,
  OWNER_OVERRIDE_NOTE,
} from "../utils/financials.js";
import {
  CONFIGURED_COMMISSION_MATCH,
  getManagerCommissionBuckets,
} from "../utils/managerCommissions.js";
import {
  managerLeadProjectFilter,
  supervisedOwnerProjectFilter,
} from "../utils/analyticsScope.js";

export const adminRouter = express.Router();

adminRouter.use(requireDb, requireAuth, requireAdmin);

function formatMoney(value) {
  return `₹${Number(value || 0).toFixed(2)}`;
}

adminRouter.get("/", async (req, res) => {
  try {
    const now = new Date();
    const istStart = startOfIstDay();
    const ownerIds = req.user.role === "admin"
      ? await User.find({ role: "owner" }).distinct("_id")
      : [];

    const [editors, snapshot, lists, recentNotifications, workloadByEditor, configuredCommissionProjects, managerDashboardStats] = await Promise.all([
      User.find({ role: "editor" }).select("name email availability isActive").sort({ name: 1 }).lean(),
      getDashboardSnapshot(Project, { istStart, now, withFinancials: false }),
      getDashboardLists(Project, { now }),
      Notification.find()
        .sort({ createdAt: -1 })
        .limit(5)
        .populate("project", "projectName")
        .lean(),
      getEditorWorkload(Project, { now }),
      req.user.role === "owner"
        ? Project.find(CONFIGURED_COMMISSION_MATCH)
            .select("projectName managerCommission manager ownerAdmin updatedAt createdAt")
            .lean()
        : Promise.resolve([]),
      req.user.role === "admin"
        ? (async () => {
            const ownFilter = managerLeadProjectFilter(req.user._id);
            const supervisedFilter = supervisedOwnerProjectFilter(req.user._id, ownerIds);
            const [ownInputs, supervisedInputs, ownLeadCount, supervisedCount] = await Promise.all([
              loadFinancialInputs(Project, ownFilter),
              loadFinancialInputs(Project, supervisedFilter),
              Project.countDocuments(ownFilter),
              Project.countDocuments(supervisedFilter),
            ]);
            const ownSummary = computeFinancialSummary(ownInputs);
            const supervisedSummary = computeFinancialSummary(supervisedInputs);
            return {
              ownLeadCount,
              supervisedCount,
              managerCommission: ownSummary.totalManagerCommission + supervisedSummary.totalManagerCommission,
            };
          })()
        : Promise.resolve(null),
    ]);

    const allProjects = lists.topProjects;
    const recentActivity = lists.recentActivity;
    const upcomingDeadlines = lists.upcomingDeadlines;

  const {
    counts: projectCounts,
    byStatus,
    projectsToday,
    overdueProjects,
    waitingPayment: waitingPaymentCount,
    paid: paidCount,
  } = snapshot;

  const totalEditors = editors.length;
  const activeEditors = editors.filter((e) => e.isActive);
  const editorMetrics = {
    available: activeEditors.filter((e) => e.availability === "available").length,
    busy: activeEditors.filter((e) => e.availability === "busy").length,
    onLeave: activeEditors.filter((e) => e.availability === "on_leave").length,
  };

  const managerCommissionSummary = req.user.role === "owner"
    ? getManagerCommissionBuckets(configuredCommissionProjects)
    : null;

  const workflowProjects = allProjects.map((p) => ({
    ...p,
    clientName: p.clientRef?.name || p.client?.name || p.clientName || "",
    paymentAmount: p.payment?.amount || 0,
    editorAmount: getEditorAmount(p),
    statusLabel: formatStatus(p.status),
    badgeColor: getBadgeColor(p.status),
    ownerAssignmentLabel: p.ownerAssignment === "admin" ? "Via Manager" : p.ownerAssignment === "direct" ? "Direct to Editor" : null,
  }));

  const editorWorkload = editors.map((e) => {
    const workload = workloadByEditor.get(String(e._id)) || {};
    return {
      _id: e._id,
      name: e.name,
      email: e.email,
      availability: e.availability,
      isActive: e.isActive,
      activeCount: workload.activeCount || 0,
      workingCount: workload.workingCount || 0,
      upcomingDeadline: workload.upcomingDeadline || null,
      pendingPayment: workload.pendingPayment || 0,
    };
  });

  const recentActivityTimeline = recentActivity.map((entry) => ({
    ...entry,
    statusLabel: formatStatus(entry.newStatus || entry.previousStatus || ""),
  }));

  res.render("admin/dashboard", {
    pageTitle: "Admin Dashboard",
    activeSection: "dashboard",
    stats: {
      totalEditors,
    },
    projectMetrics: {
      projectsToday,
      pendingAssignment: byStatus.pending_assignment || 0,
      assigned: byStatus.assigned || 0,
      working: byStatus.ongoing || 0,
      waitingReview: byStatus.submitted || 0,
      revision: byStatus.submitted || 0,
      completed: byStatus.completed || 0,
      waitingPayment: waitingPaymentCount,
      paid: paidCount,
    },
    editorMetrics,
    projectCounts,
    workflowProjects,
    editorWorkload,
    overdueProjects,
    recentNotifications,
    recentActivity: recentActivityTimeline,
    upcomingDeadlines,
    managerDashboardStats,
    managerCommissionSummary,
    formatMoney,
    formatStatus,
  });
  } catch (err) {
    console.error("Dashboard error:", err);
    req.flash("error", "Failed to load dashboard.");
    return res.redirect("/");
  }
});

// Workspace tabs group statuses the same way the three panels always did.
const WORKSPACE_TABS = {
  my: ["pending_assignment", "assigned"],
  ongoing: ["ongoing", "submitted"],
  completed: ["completed"],
};

const WORKSPACE_TAB_FOR_STATUS = {
  pending_assignment: "my",
  assigned: "my",
  ongoing: "ongoing",
  submitted: "ongoing",
  completed: "completed",
};

// `__dueMissing` keeps "no deadline" rows last in both due-date directions, which
// is what the previous client-side sort did.
const WORKSPACE_SORTS = {
  // Priority descending is the order these panels always opened in.
  priority: { priority: -1, createdAt: -1, _id: -1 },
  completed: { completedAt: -1, _id: -1 },
  newest: { createdAt: -1, _id: -1 },
  oldest: { createdAt: 1, _id: 1 },
  due_asc: { __dueMissing: 1, dueDate: 1, _id: 1 },
  due_desc: { __dueMissing: 1, dueDate: -1, _id: -1 },
};

function emptyTypeChips() {
  return { total: 0, types: ["Short", "Long"], counts: { Short: 0, Long: 0 } };
}

function workspaceSearchClause(query, editorIds) {
  const rx = new RegExp(escapeRegex(query), "i");
  const clauses = [
    { projectName: rx },
    { "client.name": rx },
    { $expr: { $regexMatch: { input: { $toString: "$_id" }, regex: escapeRegex(query), options: "i" } } },
  ];
  if (editorIds.length) clauses.push({ assignedEditor: { $in: editorIds } });
  return clauses;
}

adminRouter.get("/workspace", async (req, res) => {
  const currentTab = WORKSPACE_TABS[req.query.tab] ? req.query.tab : "my";
  const q = normalizeQuery(req.query.q);
  const priority = ["low", "medium", "high", "urgent"].includes(req.query.priority) ? req.query.priority : "all";
  const editorFilter = String(req.query.editor || "all");
  const defaultSort = currentTab === "completed" ? "completed" : "priority";
  const sort = WORKSPACE_SORTS[req.query.sort] ? req.query.sort : defaultSort;
  const typeFilter = ["Short", "Long"].includes(req.query.type) ? req.query.type : "all";

  const match = { status: { $in: WORKSPACE_TABS[currentTab] } };
  if (priority !== "all") match.priority = priority;
  if (typeFilter !== "all") match.type = typeFilter;
  if (editorFilter === "unassigned") match.assignedEditor = null;
  else if (mongoose.isValidObjectId(editorFilter)) match.assignedEditor = new mongoose.Types.ObjectId(editorFilter);

  const [editors, chipRows, activeCounts] = await Promise.all([
    User.find({ role: "editor", isActive: true })
      .select("name email availability specialization")
      .sort({ name: 1 })
      .lean(),
    Project.aggregate([
      { $match: { status: { $in: ["pending_assignment", "assigned", "ongoing", "submitted", "completed"] } } },
      { $group: { _id: { status: "$status", type: "$type" }, count: { $sum: 1 } } },
    ]),
    Project.aggregate([
      { $match: { status: { $in: ["assigned", "ongoing"] }, assignedEditor: { $ne: null } } },
      { $group: { _id: "$assignedEditor", count: { $sum: 1 } } },
    ]),
  ]);

  if (q) {
    const matchedEditors = await User.find({ name: new RegExp(escapeRegex(q), "i") }).select("_id").lean();
    match.$or = workspaceSearchClause(q, matchedEditors.map((e) => e._id));
  }

  const total = await Project.countDocuments(match);
  const pager = paginate(total, parsePage(req.query.page));

  const rows = await Project.aggregate([
    { $match: match },
    { $addFields: { __dueMissing: { $cond: [{ $eq: [{ $type: "$dueDate" }, "date"] }, 0, 1] } } },
    { $sort: WORKSPACE_SORTS[sort] },
    { $skip: pager.skip },
    { $limit: pager.pageSize },
    {
      $lookup: {
        from: "users",
        localField: "assignedEditor",
        foreignField: "_id",
        as: "__editor",
        pipeline: [{ $project: { name: 1, email: 1, availability: 1, specialization: 1 } }],
      },
    },
    {
      $lookup: {
        from: "clients",
        localField: "clientRef",
        foreignField: "_id",
        as: "__client",
        pipeline: [{ $project: { name: 1 } }],
      },
    },
    { $addFields: { assignedEditor: { $first: "$__editor" }, clientRef: { $first: "$__client" } } },
    { $unset: ["__editor", "__client", "__dueMissing"] },
  ]);

  const formatted = rows.map((p) => ({
    ...p,
    clientName: p.clientRef?.name || p.client?.name || p.clientName || "",
    latestVersion: p.submissions?.length > 0 ? p.submissions[p.submissions.length - 1].version : null,
    editorAmount: getEditorAmount(p),
    statusLabel: formatStatus(p.status),
    badgeColor: getBadgeColor(p.status),
    ownerAssignmentLabel: p.ownerAssignment === "admin" ? "Via Manager" : p.ownerAssignment === "direct" ? "Direct to Editor" : null,
  }));

  // Per-tab type chip counts derived from Project.type (not editor specialization)
  const typeChips = { my: emptyTypeChips(), ongoing: emptyTypeChips(), completed: emptyTypeChips() };
  const tabTotals = { my: 0, ongoing: 0, completed: 0 };
  for (const row of chipRows) {
    const tab = WORKSPACE_TAB_FOR_STATUS[row._id.status];
    if (!tab) continue;
    tabTotals[tab] += row.count;
    typeChips[tab].total += row.count;
    typeChips[tab].counts[row._id.type === "Long" ? "Long" : "Short"] += row.count;
  }

  const countMap = {};
  for (const c of activeCounts) countMap[String(c._id)] = c.count;
  const editorsWithCounts = editors.map((e) => ({
    ...e,
    activeCount: countMap[String(e._id)] || 0,
  }));

  res.render("admin/workspace", {
    pageTitle: "Workspace",
    activeSection: "workspace",
    projects: formatted,
    editors: editorsWithCounts,
    typeChips,
    tabTotals,
    currentTab,
    filters: { q, priority, editor: editorFilter, sort, type: typeFilter },
    tabHref: (tab) => pageHref("/admin/workspace", { tab, q, priority, editor: editorFilter, sort, type: typeFilter }, 1),
    typeHref: (type) => pageHref("/admin/workspace", { tab: currentTab, q, priority, editor: editorFilter, sort, type }, 1),
    pagination: {
      ...pager,
      hrefFor: (page) => pageHref("/admin/workspace", { tab: currentTab, q, priority, editor: editorFilter, sort, type: typeFilter }, page),
    },
    formatStatus,
    formatMoney,
  });
});

adminRouter.post("/workspace/assign", async (req, res) => {
  try {
    const { projectId, editorId, assetsFolderLink, editorAmount, notes } = req.body;

    if (!projectId || !mongoose.isValidObjectId(projectId)) {
      return res.status(400).json({ success: false, error: "Invalid project." });
    }
    if (!editorId || !mongoose.isValidObjectId(editorId)) {
      return res.status(400).json({ success: false, error: "Invalid editor." });
    }

    const amount = Number(editorAmount);
    if (!String(editorAmount ?? "").trim() || isNaN(amount) || amount <= 0) {
      return res.status(400).json({ success: false, error: "Enter a valid editor amount greater than 0." });
    }

    const project = await Project.findById(projectId);
    if (!project) {
      return res.status(404).json({ success: false, error: "Project not found." });
    }

    if (project.status !== "pending_assignment" && project.status !== "assigned") {
      return res.status(400).json({ success: false, error: "Project is already assigned." });
    }

    const editor = await User.findOne({ _id: editorId, role: "editor", isActive: true });
    if (!editor) {
      return res.status(400).json({ success: false, error: "Editor not found or inactive." });
    }

    if (editor.availability === "on_leave") {
      return res.status(400).json({ success: false, error: `${editor.name} is on leave.` });
    }

    const fromStatus = project.status;
    const previousEditorId = project.assignedEditor ? String(project.assignedEditor) : "";
    project.assignedEditor = editor._id;
    // Default the field from the editor's specialization ONLY if the project has no field yet
    if (!project.field || String(project.field).trim() === "") {
      project.field = normalizeField(editor.specialization);
    }
    project.status = "assigned";

    if (assetsFolderLink && typeof assetsFolderLink === "string" && assetsFolderLink.trim()) {
      try { new URL(assetsFolderLink); project.assetsFolderLink = assetsFolderLink.trim(); } catch { /* ignore invalid URL */ }
    }

    setEditorAmount(project, amount);

    project.activityTimeline.push({
      action: "Assigned",
      user: req.user._id,
      userName: req.user.name,
      previousStatus: fromStatus,
      newStatus: "assigned",
      notes: String(notes || "").trim(),
    });

    await project.save();
    if (previousEditorId && previousEditorId !== String(editor._id)) {
      await updateEditorAvailability(previousEditorId, User, Project);
    }
    await updateEditorAvailability(editor._id, User, Project);
    await notifyProjectAssigned(project, editor);
    await broadcastDashboardUpdate(project);

    const counts = await getDashboardCounts(Project);
    await broadcastProjectCounts(counts);

    return res.json({ success: true });
  } catch (err) {
    console.error("Workspace assign error:", err);
    return res.status(500).json({ success: false, error: "Assignment failed." });
  }
});

// --- Editors ---

adminRouter.get("/editors", async (req, res) => {
      const search = normalizeQuery(req.query?.search).slice(0, 100);
  const availability = ["available", "busy", "on_leave"].includes(req.query?.availability)
    ? req.query.availability
    : "all";

  const filter = { role: "editor" };
  if (availability !== "all") {
    // Same active-editor definition the Owner Dashboard metric counts.
    filter.availability = availability;
    filter.isActive = true;
  }
  if (search) {
    const regex = { $regex: escapeRegex(search), $options: "i" };
    filter.$or = [
      { name: regex },
      { email: regex },
      { specialization: regex },
      { contactNumber: regex },
    ];
  }

  const editors = await User.find(filter)
    .select("name email specialization contactNumber upiId availability isActive createdAt")
    .sort({ name: 1 })
    .lean();

  const activeStatuses = ["assigned", "ongoing", "submitted"];
  const workloadMap = {};
  const workloadDocs = await Project.aggregate([
    { $match: { assignedEditor: { $ne: null }, status: { $in: activeStatuses } } },
    { $group: { _id: "$assignedEditor", count: { $sum: 1 } } },
  ]);
  for (const w of workloadDocs) workloadMap[String(w._id)] = w.count;

  const rows = editors.map((editor) => ({
    ...editor,
    statusLabel: editor.isActive === false ? "Disabled" : "Active",
    workload: workloadMap[String(editor._id)] || 0,
  }));

  res.render("admin/vendors/index", {
    pageTitle: "Manage Editors",
    activeSection: "editors",
    vendors: rows,
    search,
    availability,
  });
});

adminRouter.get("/editors/new", async (req, res) => {
  res.render("admin/vendors/form", {
    pageTitle: "Create Editor",
    activeSection: "editors",
    mode: "create",
    vendor: null,
  });
});

adminRouter.post("/editors", async (req, res) => {
  try {
    const name = normalizeQuery(req.body?.name);
    const email = normalizeQuery(req.body?.email).toLowerCase();
    const password = String(req.body?.password || "");
    const contactNumber = normalizeQuery(req.body?.contactNumber);
    const specialization = normalizeField(req.body?.specialization) || "General Editor";
    const upiId = normalizeQuery(req.body?.upiId);
    const notes = normalizeQuery(req.body?.notes);

    if (!name || !email || !password) {
      req.flash("error", "Name, email, and password are required.");
      return res.redirect("/admin/editors/new");
    }

    if (password.length < 6) {
      req.flash("error", "Password must be at least 6 characters long.");
      return res.redirect("/admin/editors/new");
    }

    const existing = await User.findOne({ email });
    if (existing) { req.flash("error", "That email already exists."); return res.redirect("/admin/editors/new"); }

    const passwordHash = await bcrypt.hash(password, 10);
    const editor = await User.create({
      name, email, passwordHash, role: "editor", isActive: true,
      contactNumber, specialization, upiId, notes,
    });

    req.flash("success", "Editor created.");
    return res.redirect("/admin/editors");
  } catch (error) {
    console.error(error);
    req.flash("error", "Could not create editor.");
    return res.redirect("/admin/editors/new");
  }
});

adminRouter.get("/editors/:id", async (req, res) => {
  const { id } = req.params;
  if (!mongoose.isValidObjectId(id)) { req.flash("error", "Editor not found."); return res.redirect("/admin/editors"); }

  const editor = await User.findOne({ _id: id, role: "editor" }).lean();

  if (!editor) { req.flash("error", "Editor not found."); return res.redirect("/admin/editors"); }

  const bankDetails = serializeBankDetailsForDisplay(editor.bankDetails);
  delete editor.bankDetails;

  const projects = await Project.find({ assignedEditor: editor._id })
    .populate("clientRef", "name")
    .sort({ createdAt: -1 })
    .lean();

  const projectRows = projects.map((p) => {
    const permission = evaluateEditorPaymentPermission(req.user, p);
    return {
      _id: p._id,
      projectName: p.projectName,
      clientName: p.clientRef?.name || p.client?.name || p.clientName || "",
      status: p.status,
      completedAt: p.completedAt || null,
      editorAmount: getEditorAmount(p),
      paymentStatus: isPayoutPaid(p, "editor") ? "paid" : "pending",
      canPay: permission.allowed,
      payUrl: `/admin/projects/${p._id}/payment-done/editor`,
    };
  });

  res.render("admin/vendors/show", {
    pageTitle: editor.name,
    activeSection: "editors",
    vendor: editor,
    // Read-only, masked projection. Full account numbers are never rendered.
    bankDetails,
    projects: projectRows,
    formatMoney,
    formatStatus,
  });
});

adminRouter.get("/editors/:id/edit", async (req, res) => {
  const { id } = req.params;
  if (!mongoose.isValidObjectId(id)) { req.flash("error", "Editor not found."); return res.redirect("/admin/editors"); }

  const editor = await User.findOne({ _id: id, role: "editor" }).lean();

  if (!editor) { req.flash("error", "Editor not found."); return res.redirect("/admin/editors"); }

  // Bank details are never editable or rendered through the admin editor form.
  delete editor.bankDetails;

  res.render("admin/vendors/form", {
    pageTitle: `Edit ${editor.name}`,
    activeSection: "editors",
    mode: "edit",
    vendor: editor,
  });
});

adminRouter.post("/editors/:id/edit", async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) { req.flash("error", "Editor not found."); return res.redirect("/admin/editors"); }

    const editor = await User.findOne({ _id: id, role: "editor" });
    if (!editor) { req.flash("error", "Editor not found."); return res.redirect("/admin/editors"); }

    const name = normalizeQuery(req.body?.name);
    const email = normalizeQuery(req.body?.email).toLowerCase();
    const password = String(req.body?.password || "");
    const contactNumber = normalizeQuery(req.body?.contactNumber);
    const specialization = normalizeField(req.body?.specialization) || "General Editor";
    const notes = normalizeQuery(req.body?.notes);
    const upiId = normalizeQuery(req.body?.upiId);
    const activeState = String(req.body?.isActive || "1");

    if (!name || !email) { req.flash("error", "Name and email are required."); return res.redirect(`/admin/editors/${id}/edit`); }

    const conflict = await User.findOne({ email, _id: { $ne: editor._id } });
    if (conflict) { req.flash("error", "That email already exists."); return res.redirect(`/admin/editors/${id}/edit`); }

    editor.name = name;
    editor.email = email;
    editor.contactNumber = contactNumber;
    editor.specialization = specialization;
    editor.notes = notes;
    editor.upiId = upiId;
    if (password) {
      if (password.length < 6) {
        req.flash("error", "Password must be at least 6 characters long.");
        return res.redirect(`/admin/editors/${id}/edit`);
      }
      editor.passwordHash = await bcrypt.hash(password, 10);
    }

    if (activeState === "0") { editor.isActive = false; editor.disabledAt = new Date(); }
    else { editor.isActive = true; editor.disabledAt = null; }

    await editor.save();

    req.flash("success", "Editor updated.");
    return res.redirect("/admin/editors");
  } catch (error) {
    console.error(error);
    req.flash("error", "Could not update editor.");
    return res.redirect(`/admin/editors/${req.params.id}/edit`);
  }
});

adminRouter.post("/editors/:id/toggle", async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) { req.flash("error", "Editor not found."); return res.redirect("/admin/editors"); }

    const editor = await User.findOne({ _id: id, role: "editor" });
    if (!editor) { req.flash("error", "Editor not found."); return res.redirect("/admin/editors"); }

    editor.isActive = !editor.isActive;
    editor.disabledAt = editor.isActive ? null : new Date();
    await editor.save();

    req.flash("success", editor.isActive ? "Editor enabled." : "Editor disabled.");
    return res.redirect("/admin/editors");
  } catch (err) {
    console.error("Editor toggle error:", err);
    req.flash("error", "Something went wrong.");
    return res.redirect("/admin/editors");
  }
});

adminRouter.get("/profits", requireOwner, async (req, res) => {
  try {
    const search = normalizeQuery(req.query.q);
    const editorFilter = normalizeQuery(req.query.editor);
    const dateFrom = normalizeQuery(req.query.from);
    const dateTo = normalizeQuery(req.query.to);
    const sort = ["newest", "oldest", "earnings_high", "earnings_low"].includes(req.query.sort) ? req.query.sort : "newest";

    // Ledger filters run in MongoDB so the pager counts the filtered set. The
    // semantics match the previous client-side filters: whitespace-separated
    // search terms are ANDed, and the date range only narrows rows that carry a
    // paid date at all.
    const filters = [];
    for (const term of search.split(/\s+/).filter(Boolean)) {
      const rx = new RegExp(escapeRegex(term), "i");
      const matchedUsers = await User.find({ name: rx }).select("_id").lean();
      const nameIds = matchedUsers.map((u) => u._id);
      const clauses = [{ projectName: rx }, { "client.name": rx }];
      if (nameIds.length) {
        clauses.push({ assignedEditor: { $in: nameIds } }, { ownerAdmin: { $in: nameIds } }, { createdBy: { $in: nameIds } });
      }
      filters.push({ $or: clauses });
    }
    if (editorFilter) {
      const matchedEditors = await User.find({ role: "editor", name: new RegExp(`^${escapeRegex(editorFilter)}$`, "i") })
        .select("_id")
        .lean();
      filters.push({ assignedEditor: { $in: matchedEditors.map((e) => e._id) } });
    }

    const paidRange = [];
    const fromDate = dateFrom ? new Date(dateFrom) : null;
    if (fromDate && !isNaN(fromDate.getTime())) paidRange.push({ "payment.editor.paidAt": { $gte: fromDate } });
    const toDate = dateTo ? new Date(dateTo) : null;
    if (toDate && !isNaN(toDate.getTime())) {
      toDate.setDate(toDate.getDate() + 1);
      paidRange.push({ "payment.editor.paidAt": { $lt: toDate } });
    }
    if (paidRange.length) {
      filters.push({ $or: [{ "payment.editor.paidAt": null }, { $and: paidRange }] });
    }

    const match = { status: "completed" };
    if (filters.length) match.$and = filters;

    // Same fallbacks as getClientAmount/getEditorAmount so sorting by earnings
    // agrees with the numbers rendered in the table.
    const computedAmounts = {
      __clientAmount: {
        $cond: [
          { $gt: [{ $ifNull: ["$payment.clientAmount", 0] }, 0] },
          "$payment.clientAmount",
          { $ifNull: ["$payment.amount", 0] },
        ],
      },
      __editorAmount: {
        $cond: [
          { $gt: [{ $ifNull: ["$editorAmount", 0] }, 0] },
          "$editorAmount",
          { $ifNull: ["$payment.editorAmount", 0] },
        ],
      },
    };

    const total = await Project.countDocuments(match);
    const pager = paginate(total, parsePage(req.query.page));

    const sortSpec = {
      newest: { completedAt: -1, _id: -1 },
      oldest: { __paidMissing: 1, "payment.editor.paidAt": 1, _id: 1 },
      earnings_high: { __earnings: -1, _id: -1 },
      earnings_low: { __earnings: 1, _id: 1 },
    }[sort];

    const [[facet], editors, financialInputs] = await Promise.all([
      Project.aggregate([
        { $match: { status: "completed" } },
        { $addFields: computedAmounts },
        {
          $addFields: {
            __earnings: { $subtract: ["$__clientAmount", "$__editorAmount"] },
            __paidMissing: { $cond: [{ $eq: [{ $type: "$payment.editor.paidAt" }, "date"] }, 0, 1] },
          },
        },
        {
          $facet: {
            page: [{ $match: match }, { $sort: sortSpec }, { $skip: pager.skip }, { $limit: pager.pageSize }, { $project: { _id: 1 } }],
            // Highest/lowest always describe the whole ledger, as before.
            highest: [{ $sort: { __earnings: -1, _id: -1 } }, { $limit: 1 }, { $project: { _id: 1, projectName: 1, earnings: "$__earnings" } }],
            lowest: [{ $sort: { __earnings: 1, _id: 1 } }, { $limit: 1 }, { $project: { _id: 1, projectName: 1, earnings: "$__earnings" } }],
          },
        },
      ]),
      User.find({ role: "editor", isActive: true }).select("name").sort({ name: 1 }).lean(),
      loadFinancialInputs(Project),
    ]);

    const pageIds = facet.page.map((row) => row._id);
    const pageDocs = pageIds.length
      ? await Project.find({ _id: { $in: pageIds } })
          .populate("assignedEditor", "name email")
          .populate("ownerAdmin", "name email")
          .populate("createdBy", "name")
          .populate("clientRef", "name")
          .lean()
      : [];
    const docsById = new Map(pageDocs.map((doc) => [String(doc._id), doc]));

    const ledger = pageIds.map((id) => docsById.get(String(id))).filter(Boolean).map((p) => {
      const clientAmount = getClientAmount(p);
      const editorAmount = getEditorAmount(p);
      const earnings = getProfit(p);
      return {
        ...p,
        clientName: p.clientRef?.name || p.client?.name || p.clientName || "",
        clientAmount,
        editorAmount,
        earnings,
        paymentStatus: isPayoutPaid(p, "editor") ? "Paid" : "Pending",
        completedAtFormatted: p.completedAt ? new Date(p.completedAt).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" }) : "—",
        paidAtFormatted: p.payment?.editor?.paidAt ? new Date(p.payment.editor.paidAt).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" }) : "—",
      };
    });

    const summary = computeFinancialSummary(financialInputs);

    const totalProjects = summary.completedCount;
    const totalClientAmount = summary.totalClientAmount;
    const totalEditorAmount = summary.totalEditorAmount;
    const totalEarnings = summary.totalProfit;
    const avgEarnings = totalProjects > 0 ? totalEarnings / totalProjects : 0;

    const highestEarning = facet.highest[0] || null;
    const lowestEarning = facet.lowest[0] || null;

    res.render("admin/profits", {
      pageTitle: "Earnings Ledger",
      activeSection: "profits",
      ledger,
      totalProjects,
      totalClientAmount,
      totalEditorAmount,
      totalEarnings,
      pendingPayment: summary.pendingPayment,
      paymentMade: summary.paymentMade,
      avgEarnings,
      highestEarning,
      lowestEarning,
      editors,
      filters: { q: search, editor: editorFilter, from: dateFrom, to: dateTo, sort },
      pagination: {
        ...pager,
        hrefFor: (page) => pageHref("/admin/profits", { q: search, editor: editorFilter, from: dateFrom, to: dateTo, sort }, page),
      },
      formatMoney,
      formatStatus,
    });
  } catch (err) {
    console.error("Earnings error:", err);
    req.flash("error", "Something went wrong.");
    return res.redirect("/admin");
  }
});

// --- Editor Payments (admin only) ---

adminRouter.get("/editor-payments", async (req, res) => {
  try {
    if (req.user.role !== "admin") {
      req.flash("error", "Access denied.");
      return res.redirect("/admin");
    }

    const editors = await User.find({ role: "editor" })
      .select("name upiId availability isActive")
      .sort({ name: 1 })
      .lean();
    const editorIds = editors.map((e) => e._id);

    const allCompletedProjects = await Project.find({
      assignedEditor: { $in: editorIds },
      status: "completed",
    })
      .populate("clientRef", "name")
      .lean();

    // Paid history stays visible, but pending payouts are limited to what this
    // Manager is actually authorized to pay (never Owner-responsible projects).
    const completedProjects = allCompletedProjects.filter((project) => {
      if (isPayoutPaid(project, "editor")) return true;
      return evaluateEditorPaymentPermission(req.user, project).allowed;
    });

    const rows = computeEditorPayments(editors, completedProjects);
    const totalOutstanding = rows.reduce((s, r) => s + r.pendingAmount, 0);
    const projectsAwaiting = rows.reduce((s, r) => s + r.pendingCount, 0);
    const awaitingEditors = rows.filter((r) => r.pendingCount > 0).length;

    // Pending-payout lists are unbounded over time. Each card shows the first
    // few rows inline and links to a focused, paginated view of that editor.
    const INLINE_PENDING_LIMIT = 10;
    const focusedEditorId = mongoose.isValidObjectId(req.query.editor) ? String(req.query.editor) : null;
    let cards = rows;
    let focusedPager = null;
    let focusedEditorName = null;
    if (focusedEditorId) {
      const row = rows.find((r) => String(r.editorId) === focusedEditorId);
      focusedPager = paginate(row ? row.pendingProjects.length : 0, parsePage(req.query.page));
      focusedEditorName = row?.name || null;
      cards = row
        ? [{ ...row, pendingProjects: row.pendingProjects.slice(focusedPager.skip, focusedPager.skip + focusedPager.pageSize) }]
        : [];
    } else {
      cards = rows.map((r) => ({ ...r, pendingProjects: r.pendingProjects.slice(0, INLINE_PENDING_LIMIT) }));
    }

    res.render("admin/editor-payments", {
      pageTitle: "Editor Payments",
      activeSection: "editor-payments",
      editors: cards,
      focusedEditorId,
      focusedEditorName,
      pagination: focusedPager
        ? { ...focusedPager, hrefFor: (page) => pageHref("/admin/editor-payments", { editor: focusedEditorId }, page) }
        : null,
      summary: {
        totalEditors: editors.length,
        awaitingEditors,
        totalOutstanding,
        projectsAwaiting,
      },
      formatMoney: (v) => `₹${Number(v || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`,
      formatDate,
    });
  } catch (err) {
    console.error("Editor payments error:", err);
    req.flash("error", "Something went wrong.");
    return res.redirect("/admin");
  }
});

adminRouter.post("/editor-payments/:editorId/pay", async (req, res) => {
  try {
    if (req.user.role !== "admin") {
      return res.status(403).json({ error: "Access denied." });
    }

    const { editorId } = req.params;
    const { projectId } = req.body;
    if (!mongoose.isValidObjectId(projectId)) {
      return res.status(400).json({ error: "Invalid project." });
    }

    const project = await Project.findById(projectId);
    if (!project) {
      return res.status(404).json({ error: "Project not found." });
    }
    if (String(project.assignedEditor?._id || project.assignedEditor) !== String(editorId)) {
      return res.status(400).json({ error: "Project is not assigned to this editor." });
    }

    const permission = evaluateEditorPaymentPermission(req.user, project);
    if (!permission.allowed) {
      return res.status(permission.status).json({ error: permission.error });
    }

    const result = await markPayoutPaid(project, req.user, "editor", {
      actualPayer: permission.actualPayer,
      note: permission.override ? OWNER_OVERRIDE_NOTE : String(req.body?.note || "").trim(),
    });
    if (!result.ok) {
      return res.status(result.status || 400).json({ error: result.error });
    }
    return res.json({ success: true });
  } catch (err) {
    console.error("Editor payment error:", err);
    return res.status(500).json({ error: "Failed to mark payment." });
  }
});

adminRouter.post("/editor-payments/:editorId/pay-all", async (req, res) => {
  try {
    if (req.user.role !== "admin") {
      return res.status(403).json({ error: "Access denied." });
    }

    const { editorId } = req.params;
    const projects = await Project.find({
      assignedEditor: editorId,
      status: "completed",
      "payment.editor.status": "pending",
    });

    let paid = 0;
    let skipped = 0;
    for (const project of projects) {
      const permission = evaluateEditorPaymentPermission(req.user, project);
      if (!permission.allowed) {
        skipped++;
        continue;
      }
      const result = await markPayoutPaid(project, req.user, "editor", {
        actualPayer: permission.actualPayer,
        note: permission.override ? OWNER_OVERRIDE_NOTE : "",
      });
      if (result.ok) paid++;
      else skipped++;
    }
    return res.json({ success: true, paid, skipped });
  } catch (err) {
    console.error("Pay all error:", err);
    return res.status(500).json({ error: "Failed to mark payments." });
  }
});

adminRouter.post("/editors/:id/delete", async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) { req.flash("error", "Editor not found."); return res.redirect("/admin/editors"); }

    const editor = await User.findOne({ _id: id, role: "editor" });
    if (!editor) { req.flash("error", "Editor not found."); return res.redirect("/admin/editors"); }

    const activeProjects = await Project.countDocuments({ assignedEditor: id, status: { $in: ["assigned", "ongoing", "submitted"] } });
    if (activeProjects > 0) {
      req.flash("error", `Cannot delete: Editor has ${activeProjects} active project(s). Reassign or complete them first.`);
      return res.redirect("/admin/editors");
    }

    await User.deleteOne({ _id: editor._id });

    req.flash("success", "Editor deleted.");
    return res.redirect("/admin/editors");
  } catch (err) {
    console.error("Editor delete error:", err);
    req.flash("error", "Something went wrong.");
    return res.redirect("/admin/editors");
  }
});

// --- Clients ---

function formatDate(d) {
  if (!d) return "—";
  return new Date(d).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" });
}

adminRouter.get("/clients", async (req, res) => {
  try {
    const search = normalizeQuery(req.query.q).toLowerCase().slice(0, 100);
    const filter = {};

    if (search) {
      filter.name = { $regex: escapeRegex(search), $options: "i" };
    }

    const clients = await Client.find(filter)
      .populate("createdBy", "name")
      .sort({ name: 1 })
      .lean();

    const projectCounts = await Project.aggregate([
      { $match: { clientRef: { $ne: null } } },
      { $group: { _id: "$clientRef", count: { $sum: 1 } } },
    ]);
    const countMap = {};
    for (const c of projectCounts) {
      countMap[String(c._id)] = c.count;
    }

    const rows = clients.map((c) => ({
      ...c,
      projectCount: countMap[String(c._id)] || 0,
      assetCount: c.assets?.length || 0,
      driveLinkCount: c.driveLinks?.length || 0,
    }));

    res.render("admin/clients/index", {
      pageTitle: "Manage Clients",
      activeSection: "clients",
      clients: rows,
      search,
    });
  } catch (err) {
    console.error("Clients list error:", err);
    req.flash("error", "Something went wrong.");
    return res.redirect("/admin");
  }
});

adminRouter.get("/clients/new", async (req, res) => {
  res.render("admin/clients/form", {
    pageTitle: "New Client",
    activeSection: "clients",
    mode: "create",
    client: null,
  });
});

adminRouter.post("/clients", async (req, res) => {
  try {
    const { name, referenceAssets, notes, assets: formAssets } = req.body;

    if (!name || !String(name).trim()) {
      req.flash("error", "Client name is required.");
      return res.redirect("/admin/clients/new");
    }

    const existing = await Client.findOne({
      name: { $regex: `^${escapeRegex(String(name).trim().slice(0, 200))}$`, $options: "i" },
    });
    if (existing) {
      req.flash("error", "A client with this name already exists.");
      return res.redirect("/admin/clients/new");
    }

    var assetData = [];
    if (formAssets && Array.isArray(formAssets)) {
      var defaultIdx = -1;
      for (var i = 0; i < formAssets.length; i++) {
        var a = formAssets[i];
        if (!a || !a.driveLink || !String(a.driveLink).trim()) continue;
        assetData.push({
          label: String(a.label || "").trim(),
          driveLink: String(a.driveLink).trim(),
          description: String(a.description || "").trim(),
        });
        if (a.isDefault === "on" || a.isDefault === true) defaultIdx = assetData.length - 1;
      }
      if (assetData.length === 1) {
        assetData[0].isDefault = true;
      } else if (assetData.length > 1 && defaultIdx === -1) {
        assetData[0].isDefault = true;
      } else if (defaultIdx >= 0) {
        assetData[defaultIdx].isDefault = true;
      }
    }

    await Client.create({
      name: String(name).trim(),
      referenceAssets: String(referenceAssets || "").trim(),
      notes: String(notes || "").trim(),
      assets: assetData,
      createdBy: req.user._id,
    });

    req.flash("success", "Client created.");
    return res.redirect("/admin/clients");
  } catch (err) {
    console.error("Client create error:", err);
    if (err.code === 11000) {
      req.flash("error", "A client with this name already exists.");
    } else {
      req.flash("error", "Could not create client.");
    }
    return res.redirect("/admin/clients/new");
  }
});

adminRouter.get("/clients/:id", async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      req.flash("error", "Client not found.");
      return res.redirect("/admin/clients");
    }

    const client = await Client.findById(id).lean();
    if (!client) {
      req.flash("error", "Client not found.");
      return res.redirect("/admin/clients");
    }

    const projects = await Project.find({ clientRef: client._id })
      .populate("assignedEditor", "name")
      .sort({ createdAt: -1 })
      .lean();

    const projectRows = projects.map((p) => ({
      _id: p._id,
      projectName: p.projectName,
      status: p.status,
      statusLabel: formatStatus(p.status),
      badgeColor: getBadgeColor(p.status),
      assignedEditorName: p.assignedEditor?.name || "Unassigned",
      assignedEditorId: p.assignedEditor?._id || null,
      createdAt: formatDate(p.createdAt),
      paymentStatus: isPayoutPaid(p, "editor") ? "paid" : "pending",
    }));

    const recentProjects = projectRows.slice(0, 5);

    const allProjectRefs = await Project.countDocuments({
      $or: [
        { clientRef: client._id },
        { "client.name": client.name, clientRef: null },
      ],
    });

    res.render("admin/clients/show", {
      pageTitle: client.name,
      activeSection: "clients",
      client,
      projects: projectRows,
      recentProjects,
      totalProjects: allProjectRefs,
      formatDate,
      formatStatus,
      getBadgeColor,
      formatMoney: (v) => `₹${Number(v || 0).toFixed(2)}`,
    });
  } catch (err) {
    console.error("Client show error:", err);
    req.flash("error", "Something went wrong.");
    return res.redirect("/admin/clients");
  }
});

adminRouter.get("/clients/:id/edit", async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      req.flash("error", "Client not found.");
      return res.redirect("/admin/clients");
    }

    const client = await Client.findById(id).lean();
    if (!client) {
      req.flash("error", "Client not found.");
      return res.redirect("/admin/clients");
    }

    res.render("admin/clients/form", {
      pageTitle: `Edit ${client.name}`,
      activeSection: "clients",
      mode: "edit",
      client,
    });
  } catch (err) {
    console.error("Client edit form error:", err);
    req.flash("error", "Something went wrong.");
    return res.redirect("/admin/clients");
  }
});

adminRouter.post("/clients/:id/edit", async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      req.flash("error", "Client not found.");
      return res.redirect("/admin/clients");
    }

    const client = await Client.findById(id);
    if (!client) {
      req.flash("error", "Client not found.");
      return res.redirect("/admin/clients");
    }

    const { name, referenceAssets, notes, assets: formAssets } = req.body;

    if (!name || !String(name).trim()) {
      req.flash("error", "Client name is required.");
      return res.redirect(`/admin/clients/${id}/edit`);
    }

    const conflict = await Client.findOne({
      _id: { $ne: client._id },
      name: { $regex: `^${escapeRegex(String(name).trim().slice(0, 200))}$`, $options: "i" },
    });
    if (conflict) {
      req.flash("error", "A client with this name already exists.");
      return res.redirect(`/admin/clients/${id}/edit`);
    }

    client.name = String(name).trim();
    client.referenceAssets = String(referenceAssets || "").trim();
    client.notes = String(notes || "").trim();

    if (formAssets && Array.isArray(formAssets)) {
      var assetData = [];
      var defaultIdx = -1;
      for (var i = 0; i < formAssets.length; i++) {
        var a = formAssets[i];
        if (!a || !a.driveLink || !String(a.driveLink).trim()) continue;
        var entry = {
          label: String(a.label || "").trim(),
          driveLink: String(a.driveLink).trim(),
          description: String(a.description || "").trim(),
        };
        if (a._id && mongoose.isValidObjectId(a._id)) entry._id = a._id;
        if (a.isDefault === "on" || a.isDefault === true) defaultIdx = assetData.length;
        assetData.push(entry);
      }
      if (assetData.length === 1) {
        assetData[0].isDefault = true;
      } else if (assetData.length > 1 && defaultIdx === -1) {
        assetData[0].isDefault = true;
      } else if (defaultIdx >= 0) {
        assetData[defaultIdx].isDefault = true;
      }
      client.assets = assetData;
    }

    await client.save();

    req.flash("success", "Client updated.");
    return res.redirect(`/admin/clients/${id}`);
  } catch (err) {
    console.error("Client update error:", err);
    if (err.code === 11000) {
      req.flash("error", "A client with this name already exists.");
    } else {
      req.flash("error", "Could not update client.");
    }
    return res.redirect(`/admin/clients/${req.params.id}/edit`);
  }
});

adminRouter.post("/clients/:id/delete", async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      req.flash("error", "Client not found.");
      return res.redirect("/admin/clients");
    }

    const client = await Client.findById(id);
    if (!client) {
      req.flash("error", "Client not found.");
      return res.redirect("/admin/clients");
    }

    const referenced = await Project.countDocuments({
      $or: [
        { clientRef: client._id },
        { "client.name": client.name, clientRef: null },
      ],
    });
    if (referenced > 0) {
      req.flash("error", `Cannot delete "${client.name}" because ${referenced} project(s) reference this client. Remove the project references first.`);
      return res.redirect("/admin/clients");
    }

    await Client.deleteOne({ _id: client._id });

    req.flash("success", "Client deleted.");
    return res.redirect("/admin/clients");
  } catch (err) {
    console.error("Client delete error:", err);
    req.flash("error", "Something went wrong.");
    return res.redirect("/admin/clients");
  }
});

// --- Drive Link management ---

adminRouter.post("/clients/:id/drive-links", async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      req.flash("error", "Client not found.");
      return res.redirect("/admin/clients");
    }

    const client = await Client.findById(id);
    if (!client) {
      req.flash("error", "Client not found.");
      return res.redirect("/admin/clients");
    }

    const { label, url } = req.body;
    if (!url || !String(url).trim()) {
      req.flash("error", "Drive link URL is required.");
      return res.redirect(`/admin/clients/${id}`);
    }

    client.driveLinks.push({
      label: String(label || "").trim(),
      url: String(url).trim(),
    });

    await client.save();

    req.flash("success", "Drive link added.");
    return res.redirect(`/admin/clients/${id}`);
  } catch (err) {
    console.error("Drive link add error:", err);
    req.flash("error", "Something went wrong.");
    return res.redirect(`/admin/clients/${req.params.id}`);
  }
});

adminRouter.post("/clients/:id/drive-links/:linkId/edit", async (req, res) => {
  try {
    const { id, linkId } = req.params;
    if (!mongoose.isValidObjectId(id) || !mongoose.isValidObjectId(linkId)) {
      req.flash("error", "Invalid request.");
      return res.redirect("/admin/clients");
    }

    const client = await Client.findById(id);
    if (!client) {
      req.flash("error", "Client not found.");
      return res.redirect("/admin/clients");
    }

    const link = client.driveLinks.id(linkId);
    if (!link) {
      req.flash("error", "Drive link not found.");
      return res.redirect(`/admin/clients/${id}`);
    }

    const { label, url } = req.body;
    link.label = String(label || "").trim();
    if (url && String(url).trim()) {
      link.url = String(url).trim();
    }

    await client.save();

    req.flash("success", "Drive link updated.");
    return res.redirect(`/admin/clients/${id}`);
  } catch (err) {
    console.error("Drive link edit error:", err);
    req.flash("error", "Something went wrong.");
    return res.redirect(`/admin/clients/${req.params.id}`);
  }
});

adminRouter.post("/clients/:id/drive-links/:linkId/delete", async (req, res) => {
  try {
    const { id, linkId } = req.params;
    if (!mongoose.isValidObjectId(id) || !mongoose.isValidObjectId(linkId)) {
      req.flash("error", "Invalid request.");
      return res.redirect("/admin/clients");
    }

    const client = await Client.findById(id);
    if (!client) {
      req.flash("error", "Client not found.");
      return res.redirect("/admin/clients");
    }

    const link = client.driveLinks.id(linkId);
    if (!link) {
      req.flash("error", "Drive link not found.");
      return res.redirect(`/admin/clients/${id}`);
    }

    link.deleteOne();
    await client.save();

    req.flash("success", "Drive link deleted.");
    return res.redirect(`/admin/clients/${id}`);
  } catch (err) {
    console.error("Drive link delete error:", err);
    req.flash("error", "Something went wrong.");
    return res.redirect(`/admin/clients/${req.params.id}`);
  }
});

// --- Asset management ---

adminRouter.post("/clients/:id/assets", async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      req.flash("error", "Client not found.");
      return res.redirect("/admin/clients");
    }

    const client = await Client.findById(id);
    if (!client) {
      req.flash("error", "Client not found.");
      return res.redirect("/admin/clients");
    }

    const { label, driveLink, description } = req.body;
    if (!driveLink || !String(driveLink).trim()) {
      req.flash("error", "Asset drive link URL is required.");
      return res.redirect(`/admin/clients/${id}`);
    }

    const isDefault = client.assets.length === 0;
    client.assets.push({
      label: String(label || "").trim(),
      driveLink: String(driveLink).trim(),
      description: String(description || "").trim(),
      isDefault,
    });

    await client.save();

    req.flash("success", "Reference video added.");
    return res.redirect(`/admin/clients/${id}#assets`);
  } catch (err) {
    console.error("Asset add error:", err);
    req.flash("error", "Something went wrong.");
    return res.redirect(`/admin/clients/${req.params.id}`);
  }
});

adminRouter.post("/clients/:id/assets/:assetId/edit", async (req, res) => {
  try {
    const { id, assetId } = req.params;
    if (!mongoose.isValidObjectId(id) || !mongoose.isValidObjectId(assetId)) {
      req.flash("error", "Invalid request.");
      return res.redirect("/admin/clients");
    }

    const client = await Client.findById(id);
    if (!client) {
      req.flash("error", "Client not found.");
      return res.redirect("/admin/clients");
    }

    const asset = client.assets.id(assetId);
    if (!asset) {
      req.flash("error", "Asset not found.");
      return res.redirect(`/admin/clients/${id}`);
    }

    const { label, driveLink, description } = req.body;
    asset.label = String(label || "").trim();
    if (driveLink && String(driveLink).trim()) {
      asset.driveLink = String(driveLink).trim();
    }
    asset.description = String(description || "").trim();

    await client.save();

    req.flash("success", "Reference video updated.");
    return res.redirect(`/admin/clients/${id}#assets`);
  } catch (err) {
    console.error("Asset edit error:", err);
    req.flash("error", "Something went wrong.");
    return res.redirect(`/admin/clients/${req.params.id}`);
  }
});

adminRouter.post("/clients/:id/assets/:assetId/delete", async (req, res) => {
  try {
    const { id, assetId } = req.params;
    if (!mongoose.isValidObjectId(id) || !mongoose.isValidObjectId(assetId)) {
      req.flash("error", "Invalid request.");
      return res.redirect("/admin/clients");
    }

    const client = await Client.findById(id);
    if (!client) {
      req.flash("error", "Client not found.");
      return res.redirect("/admin/clients");
    }

    const asset = client.assets.id(assetId);
    if (!asset) {
      req.flash("error", "Asset not found.");
      return res.redirect(`/admin/clients/${id}`);
    }

    const wasDefault = asset.isDefault;
    asset.deleteOne();
    await client.save();

    if (wasDefault && client.assets.length > 0) {
      client.assets[0].isDefault = true;
      await client.save();
    }

    req.flash("success", "Reference video deleted.");
    return res.redirect(`/admin/clients/${id}#assets`);
  } catch (err) {
    console.error("Asset delete error:", err);
    req.flash("error", "Something went wrong.");
    return res.redirect(`/admin/clients/${req.params.id}`);
  }
});

adminRouter.post("/clients/:id/assets/:assetId/default", async (req, res) => {
  try {
    const { id, assetId } = req.params;
    if (!mongoose.isValidObjectId(id) || !mongoose.isValidObjectId(assetId)) {
      req.flash("error", "Invalid request.");
      return res.redirect("/admin/clients");
    }

    const client = await Client.findById(id);
    if (!client) {
      req.flash("error", "Client not found.");
      return res.redirect("/admin/clients");
    }

    const asset = client.assets.id(assetId);
    if (!asset) {
      req.flash("error", "Asset not found.");
      return res.redirect(`/admin/clients/${id}`);
    }

    for (const a of client.assets) {
      a.isDefault = false;
    }
    asset.isDefault = true;
    await client.save();

    req.flash("success", "Default reference video updated.");
    return res.redirect(`/admin/clients/${id}#assets`);
  } catch (err) {
    console.error("Asset default error:", err);
    req.flash("error", "Something went wrong.");
    return res.redirect(`/admin/clients/${req.params.id}`);
  }
});

adminRouter.post("/clients/:id/drive-links/:linkId/default", async (req, res) => {
  try {
    const { id, linkId } = req.params;
    if (!mongoose.isValidObjectId(id) || !mongoose.isValidObjectId(linkId)) {
      req.flash("error", "Invalid request.");
      return res.redirect("/admin/clients");
    }

    const client = await Client.findById(id);
    if (!client) {
      req.flash("error", "Client not found.");
      return res.redirect("/admin/clients");
    }

    const link = client.driveLinks.id(linkId);
    if (!link) {
      req.flash("error", "Drive link not found.");
      return res.redirect(`/admin/clients/${id}`);
    }

    for (const dl of client.driveLinks) {
      dl.isDefault = false;
    }
    link.isDefault = true;
    await client.save();

    req.flash("success", "Default drive link updated.");
    return res.redirect(`/admin/clients/${id}`);
  } catch (err) {
    console.error("Drive link default error:", err);
    req.flash("error", "Something went wrong.");
    return res.redirect(`/admin/clients/${req.params.id}`);
  }
});


// --- Tutorials ---

async function getNextTutorialDisplayOrder() {
  const last = await Tutorial.findOne().sort({ displayOrder: -1 }).select("displayOrder").lean();
  return last ? last.displayOrder + 1 : 0;
}

adminRouter.get("/tutorials", async (req, res) => {
  try {
    const tutorials = await Tutorial.find()
      .sort({ displayOrder: 1, createdAt: 1 })
      .lean();

    res.render("admin/tutorials/index", {
      pageTitle: "Manage Tutorials",
      activeSection: "tutorials",
      tutorials,
    });
  } catch (err) {
    console.error("Tutorials list error:", err);
    req.flash("error", "Something went wrong.");
    return res.redirect("/admin");
  }
});

adminRouter.get("/tutorials/new", async (req, res) => {
  try {
    res.render("admin/tutorials/form", {
      pageTitle: "Create Tutorial",
      activeSection: "tutorials",
      mode: "create",
      tutorial: null,
    });
  } catch (err) {
    console.error("Tutorial new form error:", err);
    req.flash("error", "Something went wrong.");
    return res.redirect("/admin/tutorials");
  }
});

adminRouter.post("/tutorials", async (req, res) => {
  try {
    const result = normalizeTutorialInput(req.body);
    if (result.error) {
      req.flash("error", result.error);
      return res.redirect("/admin/tutorials/new");
    }

    const displayOrder = await getNextTutorialDisplayOrder();
    await Tutorial.create({ ...result.fields, displayOrder, createdBy: req.user._id });

    req.flash("success", "Tutorial created.");
    return res.redirect("/admin/tutorials");
  } catch (err) {
    console.error("Tutorial create error:", err);
    req.flash("error", "Could not create tutorial.");
    return res.redirect("/admin/tutorials/new");
  }
});

adminRouter.get("/tutorials/:id/edit", async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) { req.flash("error", "Tutorial not found."); return res.redirect("/admin/tutorials"); }

    const tutorial = await Tutorial.findById(id).lean();
    if (!tutorial) { req.flash("error", "Tutorial not found."); return res.redirect("/admin/tutorials"); }

    res.render("admin/tutorials/form", {
      pageTitle: `Edit ${tutorial.title}`,
      activeSection: "tutorials",
      mode: "edit",
      tutorial,
    });
  } catch (err) {
    console.error("Tutorial edit form error:", err);
    req.flash("error", "Something went wrong.");
    return res.redirect("/admin/tutorials");
  }
});

adminRouter.post("/tutorials/:id/edit", async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) { req.flash("error", "Tutorial not found."); return res.redirect("/admin/tutorials"); }

    const tutorial = await Tutorial.findById(id);
    if (!tutorial) { req.flash("error", "Tutorial not found."); return res.redirect("/admin/tutorials"); }

    const result = normalizeTutorialInput(req.body);
    if (result.error) {
      req.flash("error", result.error);
      return res.redirect(`/admin/tutorials/${id}/edit`);
    }

    Object.assign(tutorial, result.fields);
    await tutorial.save();

    req.flash("success", "Tutorial updated.");
    return res.redirect("/admin/tutorials");
  } catch (err) {
    console.error("Tutorial update error:", err);
    req.flash("error", "Could not update tutorial.");
    return res.redirect(`/admin/tutorials/${req.params.id}/edit`);
  }
});

adminRouter.post("/tutorials/:id/delete", async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) { req.flash("error", "Tutorial not found."); return res.redirect("/admin/tutorials"); }

    const tutorial = await Tutorial.findById(id);
    if (!tutorial) { req.flash("error", "Tutorial not found."); return res.redirect("/admin/tutorials"); }

    await Tutorial.deleteOne({ _id: tutorial._id });

    req.flash("success", "Tutorial deleted.");
    return res.redirect("/admin/tutorials");
  } catch (err) {
    console.error("Tutorial delete error:", err);
    req.flash("error", "Something went wrong.");
    return res.redirect("/admin/tutorials");
  }
});
