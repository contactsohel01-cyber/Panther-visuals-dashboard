import express from "express";
import { Project } from "../models/Project.js";
import { User } from "../models/User.js";
import { requireDb } from "../middleware/requireDb.js";
import { requireAuth, requireAdmin } from "../middleware/auth.js";
import {
  formatStatus,
  getDashboardCounts,
  getEditorAmount,
  computeFinancialSummary,
  isPayoutPaid,
  loadFinancialInputs,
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
    const [counts, allUsers, ownerSplit, financialInputs] = await Promise.all([
      getDashboardCounts(Project),
      User.find().select("name email role isActive createdAt").sort({ createdAt: -1 }).lean(),
      Project.aggregate([{ $group: { _id: "$ownerAssignment", count: { $sum: 1 } } }]),
      loadFinancialInputs(Project),
    ]);

    const directAssign = ownerSplit.find((row) => row._id === "direct")?.count || 0;
    const adminAssign = ownerSplit.find((row) => row._id === "admin")?.count || 0;
    const ownerProjects = directAssign + adminAssign;

    const summary = computeFinancialSummary(financialInputs);

    const userBreakdown = {
      owners: allUsers.filter((u) => u.role === "owner").length,
      admins: allUsers.filter((u) => u.role === "admin").length,
      editors: allUsers.filter((u) => u.role === "editor").length,
      total: allUsers.length,
    };

    res.render("admin/analytics", {
      pageTitle: "Analytics",
      activeSection: "analytics",
      counts,
      userBreakdown,
      ownerProjects,
      directAssign,
      adminAssign,
      totalClientAmount: summary.totalClientAmount,
      totalEditorAmount: summary.totalEditorAmount,
      totalProfit: summary.totalProfit,
      totalPaid: summary.totalPaid,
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
    const projects = await Project.find({ status: "completed" })
      .populate("assignedEditor", "name email")
      .populate("ownerAdmin", "name email")
      .populate("clientRef", "name")
      .sort({ completedAt: -1 })
      .lean();

    const jrAdminPayments = projects.filter((p) => p.ownerAssignment === "admin");
    const editorPayments = projects.filter((p) => p.ownerAssignment === "direct");

    const jrAdminPending = jrAdminPayments.filter((p) => !isPayoutPaid(p, "admin"));
    const jrAdminPaid = jrAdminPayments.filter((p) => isPayoutPaid(p, "admin"));
    const editorPending = editorPayments.filter((p) => !isPayoutPaid(p, "editor"));
    const editorPaid = editorPayments.filter((p) => isPayoutPaid(p, "editor"));

    const now = new Date();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const paidThisMonth = projects.filter(
      (p) => (isPayoutPaid(p, "admin") && p.payment?.admin?.paidAt && new Date(p.payment.admin.paidAt) >= startOfMonth) ||
             (isPayoutPaid(p, "editor") && p.payment?.editor?.paidAt && new Date(p.payment.editor.paidAt) >= startOfMonth)
    ).length;

    const outstandingAmount = [...jrAdminPending, ...editorPending].reduce(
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
      };
    }

    // One list is rendered per request so the page no longer ships every
    // completed project twice over; each list keeps its own page cursor.
    const lists = [
      { key: "jrAdminPending", label: "JR Admin — Pending", assignee: "JR Admin", badge: "pending", rows: jrAdminPending },
      { key: "jrAdminPaid", label: "JR Admin — Paid", assignee: "JR Admin", badge: "ok", rows: jrAdminPaid },
      { key: "editorPending", label: "Editor — Pending", assignee: "Editor", badge: "pending", rows: editorPending },
      { key: "editorPaid", label: "Editor — Paid", assignee: "Editor", badge: "ok", rows: editorPaid },
    ];
    const requestedList = lists.find((entry) => entry.key === req.query.list);
    const activeList = requestedList || lists.find((entry) => entry.rows.length > 0) || lists[0];
    const pager = paginate(activeList.rows.length, parsePage(req.query.page));

    res.render("admin/payment-status", {
      pageTitle: "Payment Status",
      activeSection: "payment-status",
      lists: lists.map(({ rows, ...entry }) => ({ ...entry, count: rows.length })),
      activeList: { key: activeList.key, label: activeList.label, assignee: activeList.assignee },
      rows: activeList.rows.slice(pager.skip, pager.skip + pager.pageSize).map(fmt),
      listHref: (key, page = 1) => pageHref("/admin/payment-status", { list: key }, page),
      pagination: { ...pager, hrefFor: (page) => pageHref("/admin/payment-status", { list: activeList.key }, page) },
      pendingJrAdminCount: jrAdminPending.length,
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
