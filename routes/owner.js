import express from "express";
import bcrypt from "bcryptjs";
import mongoose from "mongoose";
import { Project } from "../models/Project.js";
import { User } from "../models/User.js";
import { requireDb } from "../middleware/requireDb.js";
import { requireAuth, requireAdmin, requireOwner } from "../middleware/auth.js";
import {
  buildFinancialDashboard,
  buildCommissionSummary,
  evaluateEditorPaymentPermission,
  getCommissionState,
} from "../utils/financials.js";
import { normalizeQuery } from "../utils/admin.js";
import { applyCommission, CommissionError } from "../utils/commission.js";
import {
  CONFIGURED_COMMISSION_MATCH,
  buildManagerCommissionRows,
  filterManagerCommissionRows,
  getManagerCommissionBuckets,
  getManagerFilterOptions,
  summarizeManagerCommissionRows,
} from "../utils/managerCommissions.js";
import {
  managerCreatedProjectFilter,
  managerLeadProjectFilter,
  ownerCreatedProjectFilter,
  supervisedOwnerProjectFilter,
} from "../utils/analyticsScope.js";
import {
  formatStatus,
  getDashboardCounts,
  getEditorAmount,
  computeFinancialSummary,
  isPayoutPaid,
  loadFinancialInputs,
  loadManagerCommissionInputs,
} from "../utils/workflow.js";
import { parsePage, paginate, pageHref } from "../utils/admin.js";

export const ownerRouter = express.Router();

ownerRouter.use(requireDb, requireAuth, requireAdmin);

function formatMoney(value) {
  return `₹${Number(value || 0).toFixed(2)}`;
}

ownerRouter.use((req, res, next) => {
  if (req.user.role !== "owner" && req.user.role !== "admin") {
    req.flash("error", "Access denied.");
    return res.redirect("/");
  }
  next();
});

ownerRouter.get("/analytics", async (req, res) => {
  try {
    if (req.user.role === "owner") {
      const ownerIds = await User.find({ role: "owner" }).distinct("_id");
      const managerIds = await User.find({ role: "admin" }).distinct("_id");
      const [counts, allUsers, ownerSplit, managerLeadCount, financialInputs, ownerCommissionInputs] = await Promise.all([
        getDashboardCounts(Project),
        User.find().select("name email role isActive createdAt").sort({ createdAt: -1 }).lean(),
        Project.aggregate([{ $group: { _id: "$ownerAssignment", count: { $sum: 1 } } }]),
        Project.countDocuments(managerCreatedProjectFilter(managerIds)),
        // Server-side scope: only owner-created completed projects ever enter
        // the owner's revenue/editor-cost payload. Manager lead money is never loaded.
        loadFinancialInputs(Project, ownerCreatedProjectFilter(ownerIds)),
        // Paid confirmed manager commissions are an owner outflow across ALL
        // owner-created project statuses (matches Manager Commissions / Payment Status).
        loadManagerCommissionInputs(Project, ownerCreatedProjectFilter(ownerIds)),
      ]);

      const directAssign = ownerSplit.find((row) => row._id === "direct")?.count || 0;
      const adminAssign = ownerSplit.find((row) => row._id === "admin")?.count || 0;
      const ownerProjects = directAssign + adminAssign;
      const summary = computeFinancialSummary(financialInputs);
      const totalManagerCommission = getManagerCommissionBuckets(ownerCommissionInputs).paidAmount;
      const totalProfit = summary.totalClientAmount - summary.totalEditorAmount - totalManagerCommission;

      const userBreakdown = {
        owners: allUsers.filter((u) => u.role === "owner").length,
        admins: allUsers.filter((u) => u.role === "admin").length,
        editors: allUsers.filter((u) => u.role === "editor").length,
        total: allUsers.length,
      };

      return res.render("admin/analytics", {
        pageTitle: "Analytics",
        activeSection: "analytics",
        isOwnerAnalytics: true,
        counts,
        managerLeadCount,
        userBreakdown,
        ownerProjects,
        directAssign,
        adminAssign,
        totalClientAmount: summary.totalClientAmount,
        totalEditorAmount: summary.totalEditorAmount,
        totalManagerCommission,
        totalProfit,
        totalPaid: summary.totalPaid,
        formatMoney,
        formatStatus,
      });
    }

    // Manager/admin analytics: own lead projects (full financials) plus
    // owner-created projects they supervise (only Editor Cost + Manager
    // Commission). Owner client revenue and profit are never fetched or passed.
    const ownerIds = await User.find({ role: "owner" }).distinct("_id");
    const ownLeadFilter = managerLeadProjectFilter(req.user._id);
    const supervisedFilter = supervisedOwnerProjectFilter(req.user._id, ownerIds);
    const [ownLeadInputs, supervisedInputs, ownLeadCount, supervisedCount] = await Promise.all([
      loadFinancialInputs(Project, ownLeadFilter),
      loadFinancialInputs(Project, supervisedFilter),
      Project.countDocuments(ownLeadFilter),
      Project.countDocuments(supervisedFilter),
    ]);
    const ownSummary = computeFinancialSummary(ownLeadInputs);
    const supervisedSummary = computeFinancialSummary(supervisedInputs);

    return res.render("admin/analytics", {
      pageTitle: "Analytics",
      activeSection: "analytics",
      isOwnerAnalytics: false,
      ownLeadCount,
      supervisedCount,
      ownLeadRevenue: ownSummary.totalClientAmount,
      ownLeadEditorCost: ownSummary.totalEditorAmount,
      ownLeadManagerCommission: ownSummary.totalManagerCommission,
      ownLeadProfit: ownSummary.totalProfit,
      supervisedEditorCost: supervisedSummary.totalEditorAmount,
      supervisedManagerCommission: supervisedSummary.totalManagerCommission,
      formatMoney,
      formatStatus,
    });
  } catch (err) {
    console.error("Analytics error:", err);
    req.flash("error", "Something went wrong.");
    return res.redirect("/admin");
  }
});

ownerRouter.get("/payment-status", async (req, res) => {
  try {
    const [projects, commissionProjects] = await Promise.all([
      Project.find({ status: "completed" })
        .populate("assignedEditor", "name email")
        .populate("ownerAdmin", "name email")
        .populate("clientRef", "name")
        .sort({ completedAt: -1 })
        .lean(),
      Project.find(CONFIGURED_COMMISSION_MATCH)
        .select("projectName client clientRef assignedEditor manager ownerAdmin managerCommission status receivedDate completedAt createdAt")
        .populate("assignedEditor", "name email")
        .populate("manager", "name email")
        .populate("ownerAdmin", "name email")
        .populate("clientRef", "name")
        .populate("managerCommission.manager", "name email")
        .lean(),
    ]);

    // Editor payout rows cover completed projects not assigned via a Manager
    // (direct, standard and unattributed); the Owner may pay any of them — with
    // an explicit override note when a Manager is responsible — and each row's
    // Pay button stays individually gated by evaluateEditorPaymentPermission.
    const editorPayments = projects.filter((p) => p.ownerAssignment !== "admin");
    const editorPending = editorPayments.filter((p) => !isPayoutPaid(p, "editor"));
    const editorPaid = editorPayments.filter((p) => isPayoutPaid(p, "editor"));

    // Manager tabs are driven by configured manager commissions (regardless of
    // Project.status) using the same canonical buckets as the dashboard card
    // and Manager Commissions page.
    const managerBuckets = getManagerCommissionBuckets(commissionProjects);
    const commissionProjectById = new Map(commissionProjects.map((p) => [String(p._id), p]));

    function fmtManagerCommission(row) {
      const project = commissionProjectById.get(row.projectId) || {};
      const received = project.receivedDate || project.createdAt;
      const paid = row.confirmed && row.status === "paid";
      return {
        _id: project._id || row.projectId,
        projectName: row.projectName,
        clientName: row.clientName,
        managerId: row.managerId,
        managerName: row.managerName,
        receivedDate: received ? new Date(received).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" }) : "—",
        completedDate: project.completedAt ? new Date(project.completedAt).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" }) : "—",
        commissionAmount: row.confirmed ? row.amount : null,
        amountLabel: row.confirmed ? formatMoney(row.amount) : "Pending calculation",
        adminPaymentStatus: paid ? "Paid" : row.confirmed ? "Pending" : "Pending calculation",
        adminPaymentBadge: paid ? "ok" : row.confirmed ? "pending" : "muted",
        isConfirmedCommission: row.confirmed,
        canPayCommission: req.user.role === "owner" && row.status === "pending",
        payCommissionUrl: `/admin/projects/${row.projectId}/commission/paid`,
      };
    }

    const jrAdminPending = managerBuckets.pending.map(fmtManagerCommission);
    const jrAdminPaid = managerBuckets.paid.map(fmtManagerCommission);

    const now = new Date();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const paidThisMonth = projects.filter(
      (p) => (isPayoutPaid(p, "admin") && p.payment?.admin?.paidAt && new Date(p.payment.admin.paidAt) >= startOfMonth) ||
             (isPayoutPaid(p, "editor") && p.payment?.editor?.paidAt && new Date(p.payment.editor.paidAt) >= startOfMonth)
    ).length;

    const pendingJrAdminCount = managerBuckets.pendingCount;
    const pendingJrAdminAmount = managerBuckets.pendingAmount;
    const outstandingAmount = pendingJrAdminAmount + editorPending.reduce(
      (sum, p) => sum + getEditorAmount(p), 0
    );

    function fmt(p) {
      return {
        ...p,
        clientName: p.clientRef?.name || p.client?.name || p.clientName || "",
        receivedDate: p.receivedDate ? new Date(p.receivedDate).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" }) : new Date(p.createdAt).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" }),
        completedDate: p.completedAt ? new Date(p.completedAt).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" }) : "—",
        paymentAmount: getEditorAmount(p),
        adminPaymentStatus: isPayoutPaid(p, "admin") ? "Paid" : "Pending",
        adminPaymentBadge: isPayoutPaid(p, "admin") ? "ok" : "pending",
        editorPaymentStatus: isPayoutPaid(p, "editor") ? "Paid" : "Pending",
        editorPaymentBadge: isPayoutPaid(p, "editor") ? "ok" : "pending",
        // Authority is decided here, not in the template. A button that this
        // user may not use is never rendered, and the POST route re-checks it.
        canPayEditor: evaluateEditorPaymentPermission(req.user, p).allowed,
        canPayAdmin: req.user.role === "owner" && !isPayoutPaid(p, "admin"),
        payEditorUrl: `/admin/projects/${p._id}/payment-done/editor`,
        payAdminUrl: `/admin/projects/${p._id}/payment-done/admin`,
      };
    }

    // One list is rendered per request so the page no longer ships every
    // completed project twice over; each list keeps its own page cursor.
    const lists = [
      { key: "jrAdminPending", label: "Manager — Pending", assignee: "Manager", badge: "pending", rows: jrAdminPending },
      { key: "jrAdminPaid", label: "Manager — Paid", assignee: "Manager", badge: "ok", rows: jrAdminPaid },
      { key: "editorPending", label: "Editor — Pending", assignee: "Editor", badge: "pending", rows: editorPending },
      { key: "editorPaid", label: "Editor — Paid", assignee: "Editor", badge: "ok", rows: editorPaid },
    ];
    const requestedList = lists.find((entry) => entry.key === req.query.list);
    const activeList = requestedList || lists.find((entry) => entry.rows.length > 0) || lists[0];
    const pager = paginate(activeList.rows.length, parsePage(req.query.page));
    const isManagerList = activeList.key.indexOf("jrAdmin") === 0;
    const rowFormatter = isManagerList ? (row) => row : fmt;

    res.render("admin/payment-status", {
      pageTitle: "Payment Status",
      activeSection: "payment-status",
      lists: lists.map(({ rows, ...entry }) => ({ ...entry, count: rows.length })),
      activeList: { key: activeList.key, label: activeList.label, assignee: activeList.assignee },
      rows: activeList.rows.slice(pager.skip, pager.skip + pager.pageSize).map(rowFormatter),
      listHref: (key, page = 1) => pageHref("/admin/payment-status", { list: key }, page),
      pagination: { ...pager, hrefFor: (page) => pageHref("/admin/payment-status", { list: activeList.key }, page) },
      pendingJrAdminCount,
      pendingJrAdminAmount,
      pendingEditorCount: editorPending.length,
      paidThisMonth,
      outstandingAmount,
      formatMoney,
      formatStatus,
    });
  } catch (err) {
    console.error("Payment status error:", err);
    req.flash("error", "Something went wrong.");
    return res.redirect("/admin");
  }
});

// ---------------------------------------------------------------------------
// Manager management (Owner only)
// Manager == existing technical role "admin". Activation reuses isActive /
// disabledAt; no parallel status field exists.
// ---------------------------------------------------------------------------

async function managerProjectCounts(managerIds) {
  if (!managerIds.length) return new Map();
  const rows = await Project.aggregate([
    { $match: { $or: [{ manager: { $in: managerIds } }, { ownerAdmin: { $in: managerIds } }] } },
    { $group: { _id: { $ifNull: ["$manager", "$ownerAdmin"] }, count: { $sum: 1 } } },
  ]);
  return new Map(rows.map((row) => [String(row._id), row.count]));
}

ownerRouter.get("/managers", requireOwner, async (req, res) => {
  try {
    const managers = await User.find({ role: "admin" })
      .select("name email isActive disabledAt createdAt")
      .sort({ name: 1 })
      .lean();
    const counts = await managerProjectCounts(managers.map((m) => m._id));

    res.render("admin/managers/index", {
      pageTitle: "Managers",
      activeSection: "managers",
      managers: managers.map((m) => ({ ...m, projectCount: counts.get(String(m._id)) || 0 })),
    });
  } catch (err) {
    console.error("Managers list error:", err);
    req.flash("error", "Something went wrong.");
    return res.redirect("/admin");
  }
});

ownerRouter.get("/managers/new", requireOwner, (req, res) => {
  res.render("admin/managers/form", {
    pageTitle: "Create Manager",
    activeSection: "managers",
    mode: "create",
    manager: null,
  });
});

ownerRouter.post("/managers", requireOwner, async (req, res) => {
  try {
    const name = normalizeQuery(req.body?.name);
    const email = normalizeQuery(req.body?.email).toLowerCase();
    const password = String(req.body?.password || "");

    if (!name || !email || !password) {
      req.flash("error", "Name, email, and password are required.");
      return res.redirect("/admin/managers/new");
    }
    if (password.length < 6) {
      req.flash("error", "Password must be at least 6 characters long.");
      return res.redirect("/admin/managers/new");
    }
    if (await User.findOne({ email })) {
      req.flash("error", "That email already exists.");
      return res.redirect("/admin/managers/new");
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const manager = await User.create({
      name,
      email,
      passwordHash,
      role: "admin",
      isActive: true,
    });

    if (req.accepts(["html", "json"]) === "json") {
      return res.status(201).json({ success: true, manager: { id: String(manager._id), name, email, isActive: true } });
    }
    req.flash("success", "Manager created.");
    return res.redirect("/admin/managers");
  } catch (err) {
    console.error("Manager create error:", err);
    if (req.accepts(["html", "json"]) === "json") {
      return res.status(400).json({ error: "Could not create manager." });
    }
    req.flash("error", "Could not create manager.");
    return res.redirect("/admin/managers/new");
  }
});

// Manager profile. Any authenticated Manager or the Owner may view it; the
// Owner-only controls (edit, commission pay) are gated in the view and by the
// existing POST route guards.
ownerRouter.get("/managers/:id", async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      req.flash("error", "Manager not found.");
      return res.redirect("/admin/managers");
    }

    const manager = await User.findOne({ _id: id, role: "admin" }).lean();
    if (!manager) {
      req.flash("error", "Manager not found.");
      return res.redirect("/admin/managers");
    }

    const projects = await Project.find({
      $or: [{ manager: manager._id }, { ownerAdmin: manager._id }],
    })
      .populate("assignedEditor", "name email upiId")
      .populate("clientRef", "name")
      .sort({ createdAt: -1 })
      .lean();

    const commissionRows = buildCommissionSummary(projects).rows;
    const commissionByProject = new Map(commissionRows.map((row) => [String(row.projectId), row]));

    const rows = projects.map((p) => {
      const commission = commissionByProject.get(String(p._id)) || null;
      const permission = evaluateEditorPaymentPermission(req.user, p);
      return {
        _id: p._id,
        projectName: p.projectName,
        clientName: p.clientRef?.name || p.client?.name || p.clientName || "",
        status: p.status,
        editorId: p.assignedEditor?._id || null,
        editorName: p.assignedEditor?.name || "Unassigned",
        editorAmount: getEditorAmount(p),
        editorPaymentStatus: isPayoutPaid(p, "editor") ? "paid" : "pending",
        canPayEditor: permission.allowed,
        payEditorUrl: `/admin/projects/${p._id}/payment-done/editor`,
        commission,
        canPayCommission: req.user.role === "owner" && !!commission && commission.status === "pending",
        payCommissionUrl: `/admin/projects/${p._id}/commission/paid`,
      };
    });

    const mine = commissionRows.filter((row) => String(row.managerId || "") === String(manager._id));
    const confirmed = mine.filter((row) => row.status !== "unconfirmed");
    const commissionSummary = {
      earned: confirmed.reduce((sum, row) => sum + Number(row.amount || 0), 0),
      paid: confirmed.filter((row) => row.status === "paid").reduce((sum, row) => sum + Number(row.amount || 0), 0),
      pending: confirmed.filter((row) => row.status === "pending").reduce((sum, row) => sum + Number(row.amount || 0), 0),
      confirmedCount: confirmed.length,
      unconfirmedCount: mine.length - confirmed.length,
    };

    res.render("admin/managers/show", {
      pageTitle: manager.name,
      activeSection: "managers",
      manager,
      projects: rows,
      commissionSummary,
      isOwner: req.user.role === "owner",
      formatMoney,
      formatStatus,
    });
  } catch (err) {
    console.error("Manager profile error:", err);
    req.flash("error", "Something went wrong.");
    return res.redirect("/admin/managers");
  }
});

ownerRouter.get("/managers/:id/edit", requireOwner, async (req, res) => {
  const { id } = req.params;
  if (!mongoose.isValidObjectId(id)) {
    req.flash("error", "Manager not found.");
    return res.redirect("/admin/managers");
  }
  const manager = await User.findOne({ _id: id, role: "admin" }).lean();
  if (!manager) {
    req.flash("error", "Manager not found.");
    return res.redirect("/admin/managers");
  }
  res.render("admin/managers/form", {
    pageTitle: `Edit ${manager.name}`,
    activeSection: "managers",
    mode: "edit",
    manager,
  });
});

ownerRouter.post("/managers/:id/edit", requireOwner, async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ error: "Manager not found." });
    }
    const manager = await User.findOne({ _id: id, role: "admin" });
    if (!manager) {
      return res.status(404).json({ error: "Manager not found." });
    }

    const name = normalizeQuery(req.body?.name);
    const email = normalizeQuery(req.body?.email).toLowerCase();
    const password = String(req.body?.password || "");

    if (!name || !email) {
      req.flash("error", "Name and email are required.");
      return res.redirect(`/admin/managers/${id}/edit`);
    }
    const conflict = await User.findOne({ email, _id: { $ne: manager._id } });
    if (conflict) {
      req.flash("error", "That email already exists.");
      return res.redirect(`/admin/managers/${id}/edit`);
    }
    if (password && password.length < 6) {
      req.flash("error", "Password must be at least 6 characters long.");
      return res.redirect(`/admin/managers/${id}/edit`);
    }

    manager.name = name;
    manager.email = email;
    if (password) manager.passwordHash = await bcrypt.hash(password, 10);
    await manager.save();

    if (req.accepts(["html", "json"]) === "json") {
      return res.json({ success: true });
    }
    req.flash("success", "Manager updated.");
    return res.redirect("/admin/managers");
  } catch (err) {
    console.error("Manager update error:", err);
    req.flash("error", "Could not update manager.");
    return res.redirect(`/admin/managers/${req.params.id}/edit`);
  }
});

// Soft deactivation is preferred: historical attribution is untouched and the
// Manager can no longer log in or be selected for new assignments.
ownerRouter.post("/managers/:id/deactivate", requireOwner, async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ error: "Manager not found." });
    }
    const manager = await User.findOneAndUpdate(
      { _id: id, role: "admin" },
      { $set: { isActive: false, disabledAt: new Date() } },
      { new: true },
    );
    if (!manager) return res.status(404).json({ error: "Manager not found." });

    if (req.accepts(["html", "json"]) === "json") {
      return res.json({ success: true, isActive: false });
    }
    req.flash("success", "Manager deactivated. Existing projects keep their attribution.");
    return res.redirect("/admin/managers");
  } catch (err) {
    console.error("Manager deactivate error:", err);
    return res.status(500).json({ error: "Could not deactivate manager." });
  }
});

ownerRouter.post("/managers/:id/activate", requireOwner, async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ error: "Manager not found." });
    }
    const manager = await User.findOneAndUpdate(
      { _id: id, role: "admin" },
      { $set: { isActive: true, disabledAt: null } },
      { new: true },
    );
    if (!manager) return res.status(404).json({ error: "Manager not found." });

    if (req.accepts(["html", "json"]) === "json") {
      return res.json({ success: true, isActive: true });
    }
    req.flash("success", "Manager activated.");
    return res.redirect("/admin/managers");
  } catch (err) {
    console.error("Manager activate error:", err);
    return res.status(500).json({ error: "Could not activate manager." });
  }
});

// Hard deletion is allowed only when the Manager is not referenced by any
// project, commission, or audit record. Otherwise the record is kept so
// historical financial attribution survives.
ownerRouter.post("/managers/:id/delete", requireOwner, async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ error: "Manager not found." });
    }
    const manager = await User.findOne({ _id: id, role: "admin" });
    if (!manager) return res.status(404).json({ error: "Manager not found." });

    const references = await Project.countDocuments({
      $or: [{ manager: manager._id }, { ownerAdmin: manager._id }, { createdBy: manager._id }, { "managerCommission.manager": manager._id }],
    });
    if (references > 0) {
      if (req.accepts(["html", "json"]) === "json") {
        return res.status(409).json({
          error: "This Manager is referenced by existing projects and cannot be deleted. Deactivate instead.",
        });
      }
      req.flash("error", "This Manager is referenced by existing projects and cannot be deleted. Deactivate instead.");
      return res.redirect("/admin/managers");
    }

    await User.deleteOne({ _id: manager._id, role: "admin" });
    if (req.accepts(["html", "json"]) === "json") {
      return res.json({ success: true });
    }
    req.flash("success", "Manager deleted.");
    return res.redirect("/admin/managers");
  } catch (err) {
    console.error("Manager delete error:", err);
    return res.status(500).json({ error: "Could not delete manager." });
  }
});

// ---------------------------------------------------------------------------
// Project-specific Manager commission (Owner only, rate-agnostic)
// ---------------------------------------------------------------------------

ownerRouter.post("/projects/:id/commission", requireOwner, async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) return res.status(400).json({ error: "Project not found." });

    const project = await Project.findById(id);
    if (!project) return res.status(404).json({ error: "Project not found." });

    applyCommission(project, req.body || {}, req.user._id);

    await project.save();

    if (req.accepts(["html", "json"]) === "json") {
      return res.json({ success: true, commission: getCommissionState(project) });
    }
    req.flash("success", "Commission configuration saved.");
    return res.redirect(`/admin/projects/${id}`);
  } catch (err) {
    if (err instanceof CommissionError) {
      return res.status(err.status).json({ error: err.message });
    }
    console.error("Commission update error:", err);
    return res.status(500).json({ error: "Could not save commission configuration." });
  }
});

ownerRouter.post("/projects/:id/commission/paid", requireOwner, async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) return res.status(400).json({ error: "Project not found." });

    const project = await Project.findById(id);
    if (!project) return res.status(404).json({ error: "Project not found." });
    if (!project.managerCommission?.amountConfirmed || project.managerCommission?.amount === null) {
      return res.status(400).json({ error: "Record a confirmed commission amount before marking it paid." });
    }

    const now = new Date();
    const updated = await Project.findOneAndUpdate(
      {
        _id: project._id,
        "managerCommission.amountConfirmed": true,
        "managerCommission.status": { $ne: "paid" },
      },
      {
        $set: {
          "managerCommission.status": "paid",
          "managerCommission.paidAt": now,
          "managerCommission.paidBy": req.user._id,
        },
        $push: {
          "managerCommission.history": {
            action: "paid",
            amount: project.managerCommission.amount,
            rateType: project.managerCommission.rateType,
            rateValue: project.managerCommission.rateValue,
            note: normalizeQuery(req.body?.note),
            recordedBy: req.user._id,
            recordedAt: now,
          },
        },
      },
      { new: true, runValidators: true },
    );

    if (!updated) {
      return res.status(409).json({ error: "Commission is already marked paid." });
    }

    if (req.accepts(["html", "json"]) === "json") {
      return res.json({ success: true, commission: getCommissionState(updated) });
    }
    req.flash("success", "Commission marked paid.");
    return res.redirect(`/admin/projects/${id}`);
  } catch (err) {
    console.error("Commission paid error:", err);
    return res.status(500).json({ error: "Could not mark commission paid." });
  }
});

// ---------------------------------------------------------------------------
// Consolidated financial dashboard (Owner-only global visibility)
// ---------------------------------------------------------------------------

ownerRouter.get("/financial-dashboard", requireOwner, async (req, res) => {
  try {
    const projects = await Project.find()
      .populate("assignedEditor", "name email")
      .populate("manager", "name email")
      .populate("ownerAdmin", "name email")
      .populate("clientRef", "name")
      .populate("payment.editor.paidBy", "name")
      .populate("managerCommission.manager", "name email")
      .lean();

    const dashboard = buildFinancialDashboard(projects);

    if (req.accepts(["html", "json"]) === "json" || req.query.format === "json") {
      return res.json(dashboard);
    }

    res.render("admin/financial-dashboard", {
      pageTitle: "Financial Dashboard",
      activeSection: "financial-dashboard",
      ...dashboard,
      formatMoney,
      formatStatus,
    });
  } catch (err) {
    console.error("Financial dashboard error:", err);
    if (req.accepts(["html", "json"]) === "json") {
      return res.status(500).json({ error: "Could not load financial dashboard." });
    }
    req.flash("error", "Something went wrong.");
    return res.redirect("/admin");
  }
});

ownerRouter.get("/manager-commissions", requireOwner, async (req, res) => {
  try {
    const search = normalizeQuery(req.query.q);
    const status = ["pending", "paid"].includes(req.query.status) ? req.query.status : "all";
    const manager = normalizeQuery(req.query.manager);

    const projects = await Project.find(CONFIGURED_COMMISSION_MATCH)
      .select("projectName client clientRef manager ownerAdmin managerCommission updatedAt createdAt")
      .populate("clientRef", "name")
      .populate("manager", "name email")
      .populate("ownerAdmin", "name email")
      .populate("managerCommission.manager", "name email")
      .lean();

    const allRows = buildManagerCommissionRows(projects);
    const summary = summarizeManagerCommissionRows(allRows);
    const managers = getManagerFilterOptions(allRows);
    const filtered = filterManagerCommissionRows(allRows, { search, status, manager });
    const pager = paginate(filtered.length, parsePage(req.query.page));
    const rows = filtered.slice(pager.skip, pager.skip + pager.pageSize);
    const pagination = {
      ...pager,
      hrefFor: (page) => pageHref("/admin/manager-commissions", { q: search, status, manager }, page),
    };

    return res.render("admin/manager-commissions", {
      pageTitle: "Manager Commissions",
      activeSection: "manager-commissions",
      rows,
      summary,
      managers,
      filters: { search, status, manager },
      pagination,
      formatMoney,
    });
  } catch (err) {
    console.error("Manager commissions error:", err);
    req.flash("error", "Something went wrong.");
    return res.redirect("/admin");
  }
});

ownerRouter.get("/users", async (req, res) => {
  try {
    const users = await User.find()
      .select("name email role isActive availability createdAt")
      .sort({ name: 1 })
      .lean();

    res.render("admin/users", {
      pageTitle: "All Users",
      activeSection: "users",
      users,
      formatStatus,
    });
  } catch (err) {
    console.error("Users error:", err);
    req.flash("error", "Something went wrong.");
    return res.redirect("/admin");
  }
});
