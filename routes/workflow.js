import express from "express";
import mongoose from "mongoose";
import { Project } from "../models/Project.js";
import { Client } from "../models/Client.js";
import { Notification } from "../models/Notification.js";
import { User } from "../models/User.js";
import { Tutorial } from "../models/Tutorial.js";
import { requireDb } from "../middleware/requireDb.js";
import { requireAuth, requireAdmin, requireEditor } from "../middleware/auth.js";
import { normalizeField, normalizeProjectType, normalizeQuery, parsePage, paginate, pageHref, startOfIstDay } from "../utils/admin.js";
import { applyCommission, CommissionError, normalizeCommissionInput } from "../utils/commission.js";
import {
  evaluateEditorPaymentPermission,
  getCommissionState,
  OWNER_OVERRIDE_NOTE,
} from "../utils/financials.js";
import {
  applyBankDetails,
  describeBankStorageRequirement,
  serializeBankDetailsForDisplay,
  validateBankDetails,
} from "../utils/bankDetails.js";
import {
  isValidStatus,
  canTransition,
  getBadgeColor,
  getAllowedTransitions,
  formatStatus,
  getTimelineAction,
  getDashboardCounts,
  updateEditorAvailability,
  getEditorAmount,
  getProfit,
  setEditorAmount,
  markPayoutPaid,
  isPayoutPaid,
} from "../utils/workflow.js";
import {
  createNotification,
  notifyProjectCreated,
  notifyProjectAssigned,
  notifyProjectAccepted,
  notifyFeedbackAdded,
  broadcastDashboardUpdate,
  broadcastProjectCounts,
} from "../utils/notifications.js";
export const workflowRouter = express.Router();

function escapeRegex(str) {
  return str.replace(/[/\-\\^$*+?.()|[\]{}]/g, "\\$&");
}

async function getProjectFormData(req) {
  const editors = await User.find({ role: "editor", isActive: true })
    .sort({ name: 1 })
    .lean();

  const admins = req.user.role === "owner"
    ? await User.find({ role: "admin", isActive: true }).sort({ name: 1 }).lean()
    : [];

  const clients = await Client.find().sort({ name: 1 }).lean();

  const projectCounts = await Project.aggregate([
    { $match: { clientRef: { $ne: null } } },
    { $group: { _id: "$clientRef", count: { $sum: 1 } } },
  ]);
  const countMap = {};
  for (const c of projectCounts) {
    countMap[String(c._id)] = c.count;
  }

  const clientsWithCounts = clients.map((c) => ({
    ...c,
    projectCount: countMap[String(c._id)] || 0,
  }));

  return { editors, admins, clients: clientsWithCounts, formatStatus };
}

// --- Admin: Create project ---

workflowRouter.get(
  "/admin/projects/new",
  requireDb,
  requireAuth,
  requireAdmin,
  async (req, res) => {
    const formData = await getProjectFormData(req);

    res.render("admin/projects/form", {
      pageTitle: "Create Project",
      activeSection: "projects",
      mode: "create",
      project: null,
      ...formData,
    });
  },
);

workflowRouter.post(
  "/admin/projects",
  requireDb,
  requireAuth,
  requireAdmin,
  async (req, res) => {
    try {
      const {
        clientName,
        clientReferenceAssets,
        clientNotes,
        projectName,
        type,
        assignedEditor,
        field,
        assetsFolderLink,
        projectFilesLink,
        priority,
        dueDate,
        notes,
        paymentAmount,
        supervisor,
        commissionRateType,
        commissionRateValue,
        clientAmount,
        editorAmount,
        clientMode,
        clientId,
        receivedDate,
      } = req.body;

      if (!clientName || !clientName.trim()) {
        req.flash("error", "Client name is required.");
        return res.redirect("/admin/projects/new");
      }
      if (!projectName || !projectName.trim()) {
        req.flash("error", "Project name is required.");
        return res.redirect("/admin/projects/new");
      }
      if (!projectFilesLink || !String(projectFilesLink).trim()) {
        req.flash("error", "Project Files Link is required.");
        return res.redirect("/admin/projects/new");
      }

      if (assignedEditor && !mongoose.isValidObjectId(assignedEditor)) {
        req.flash("error", "Invalid editor selection.");
        return res.redirect("/admin/projects/new");
      }

      let editorSpecialization = "";
      if (assignedEditor) {
        const editor = await User.findOne({ _id: assignedEditor, role: "editor" });
        if (!editor) {
          req.flash("error", "Selected editor not found.");
          return res.redirect("/admin/projects/new");
        }
        editorSpecialization = editor.specialization || "";
        if (editor.availability === "on_leave") {
          req.flash("error", "Cannot assign project. Editor is on leave.");
          return res.redirect("/admin/projects/new");
        }
      }

      // Field default: explicit field input wins; otherwise inherit from editor's specialization
      const projectField = field && String(field).trim() !== ""
        ? normalizeField(field)
        : (editorSpecialization ? normalizeField(editorSpecialization) : "");

      // Supervisor and commission are Owner-only decisions. Picking an active
      // Manager means the Manager supervises (and pays) the Editor; otherwise
      // the Owner supervises directly.
      const supervisorRaw = String(supervisor ?? "").trim();
      const ownerSupervisesDirect =
        req.user.role === "owner" && (supervisorRaw === "" || supervisorRaw === "owner");
      const ownerAssignsManager =
        req.user.role === "owner" && supervisorRaw !== "" && supervisorRaw !== "owner";
      let selectedManagerId = "";
      let selectedManager = null;

      if (ownerAssignsManager) {
        if (!mongoose.isValidObjectId(supervisorRaw)) {
          req.flash("error", "Invalid Manager selection.");
          return res.redirect("/admin/projects/new");
        }
        selectedManager = await User.findOne({ _id: supervisorRaw, role: "admin", isActive: true });
        if (!selectedManager) {
          req.flash("error", "Selected Manager is inactive or no longer available.");
          return res.redirect("/admin/projects/new");
        }
        selectedManagerId = String(selectedManager._id);
        try {
          normalizeCommissionInput(
            { rateType: commissionRateType, rateValue: commissionRateValue },
            { formMode: true },
          );
        } catch (err) {
          if (!(err instanceof CommissionError)) throw err;
          req.flash("error", err.message);
          return res.redirect("/admin/projects/new");
        }
      }

      const responsiblePayer = ownerAssignsManager ? "manager" : "owner";

      if (ownerSupervisesDirect && assignedEditor) {
        const eaInput = String(editorAmount ?? "").trim();
        if (eaInput === "" || isNaN(Number(editorAmount)) || Number(editorAmount) < 0) {
          req.flash("error", "Editor Amount is required when assigning directly to an editor.");
          return res.redirect("/admin/projects/new");
        }
      }

      const ca = Number(clientAmount || paymentAmount) || 0;
      const ea = Number(editorAmount) || 0;
      const paymentData = {
        amount: ca,
        clientAmount: ca,
        editorAmount: ea,
        editor: {
          responsiblePayer,
          responsibleManager: selectedManagerId || null,
        },
      };

      let client = null;
      if (clientMode === "existing" && clientId && mongoose.isValidObjectId(clientId)) {
        client = await Client.findById(clientId);
        if (!client) {
          req.flash("error", "Selected client not found.");
          return res.redirect("/admin/projects/new");
        }
      } else {
        client = await Client.findOne({ name: { $regex: `^${escapeRegex(clientName.trim())}$`, $options: "i" } });
        if (!client) {
          client = await Client.create({
            name: clientName.trim(),
            referenceAssets: String(clientReferenceAssets || "").trim(),
            notes: String(clientNotes || "").trim(),
            createdBy: req.user._id,
          });
          if (assetsFolderLink && String(assetsFolderLink).trim()) {
            client.driveLinks.push({ label: "Project", url: String(assetsFolderLink).trim() });
          }
        }
      }

      const project = await Project.create({
        client: { name: client.name },
        clientRef: client._id,
        projectName: projectName.trim(),
        type: normalizeProjectType(type),
        assignedEditor: assignedEditor || null,
        field: projectField,
        assetsFolderLink: String(assetsFolderLink || "").trim(),
        projectFilesLink: String(projectFilesLink || "").trim(),
        priority: priority || "medium",
        dueDate: dueDate || null,
        receivedDate: receivedDate || undefined,
        notes: String(notes || "").trim(),
        payment: paymentData,
        editorAmount: ea,
        status: assignedEditor ? "assigned" : "pending_assignment",
        ownerAssignment: req.user.role === "owner" ? (ownerAssignsManager ? "admin" : "direct") : null,
        manager: selectedManagerId || null,
        ownerAdmin: selectedManagerId || null,
        createdBy: req.user._id,
      });

      if (ownerAssignsManager) {
        applyCommission(
          project,
          { rateType: commissionRateType, rateValue: commissionRateValue },
          req.user._id,
          { formMode: true },
        );
      }

      client.projects.push(project._id);
      await client.save();

      project.activityTimeline.push({
        action: "Project Created",
        user: req.user._id,
        userName: req.user.name,
        previousStatus: "",
        newStatus: "pending_assignment",
        notes: `Project created by ${req.user.name}`,
      });

      if (assignedEditor) {
        const editor = await User.findById(assignedEditor);
        if (editor) {
          project.assignedEditor = editor._id;
          project.status = "assigned";
          const assignNote = ownerSupervisesDirect
            ? `Assigned directly to ${editor.name}`
            : `Assigned to ${editor.name}`;
          project.activityTimeline.push({
            action: "Assigned",
            user: req.user._id,
            userName: req.user.name,
            previousStatus: "pending_assignment",
            newStatus: "assigned",
            notes: assignNote,
          });
          await notifyProjectAssigned(project, editor);
        }
      }

      if (ownerAssignsManager && selectedManager) {
        project.activityTimeline.push({
          action: "Project Created",
          user: req.user._id,
          userName: req.user.name,
          previousStatus: "",
          newStatus: "pending_assignment",
          notes: `Assigned to Manager ${selectedManager.name} for editor assignment`,
        });
      }

      await project.save();
      await notifyProjectCreated(project, req.user);
      await broadcastDashboardUpdate(project);

      await broadcastProjectCounts(await getDashboardCounts(Project));

      req.flash("success", `Project "${project.projectName}" created.`);
      return res.redirect(`/admin/projects/${project._id}`);
    } catch (err) {
      console.error("Project creation error:", err);
      req.flash("error", "Failed to create project.");
      return res.redirect("/admin/projects/new");
    }
  },
);

// --- Admin: List all projects ---

workflowRouter.get(
  "/admin/projects",
  requireDb,
  requireAuth,
  requireAdmin,
  async (req, res) => {
    const filter = req.query.filter || "all";
    const typeFilter = String(req.query.type || "").trim();
    const search = normalizeQuery(req.query.q);

    const match = {};
    if (filter === "unassigned") match.status = "pending_assignment";
    else if (filter === "active") match.status = { $in: ["assigned", "ongoing"] };
    else if (filter === "review") match.status = "submitted";
    else if (filter === "completed") match.status = "completed";
    else if (filter === "assigned") match.status = "assigned";
    else if (filter === "ongoing") match.status = "ongoing";
    else if (filter === "overdue") {
      match.status = { $ne: "completed" };
      match.dueDate = { $lt: new Date() };
    } else if (filter === "today") {
      match.createdAt = { $gte: startOfIstDay() };
    }

    if (typeFilter === "Short" || typeFilter === "Long") {
      match.type = typeFilter;
    }

    // Search runs in MongoDB so pagination counts the filtered set, not just the
    // rows that happened to load. Editor-name matches resolve to ids first.
    if (search) {
      const rx = new RegExp(escapeRegex(search), "i");
      const editorIds = await User.find({ name: rx }).select("_id").lean();
      match.$or = [
        { projectName: rx },
        { "client.name": rx },
        { $expr: { $regexMatch: { input: { $toString: "$_id" }, regex: escapeRegex(search), options: "i" } } },
      ];
      if (editorIds.length) match.$or.push({ assignedEditor: { $in: editorIds.map((e) => e._id) } });
    }

    const total = await Project.countDocuments(match);
    const pager = paginate(total, parsePage(req.query.page));

    const projects = await Project.find(match)
      .populate("assignedEditor", "name email")
      .populate("createdBy", "name")
      .populate("clientRef", "name")
      .sort({ priority: -1, createdAt: -1, _id: -1 })
      .skip(pager.skip)
      .limit(pager.pageSize)
      .lean();

    const counts = await getDashboardCounts(Project);

    const formatted = projects.map((p) => ({
      ...p,
      clientName: p.client?.name || p.clientName || "",
      typeLabel: p.type || "Short",
      paymentAmount: p.payment?.amount || 0,
      statusLabel: formatStatus(p.status),
      badgeColor: getBadgeColor(p.status),
      ownerAssignmentLabel: p.ownerAssignment === "admin" ? "Via Manager" : p.ownerAssignment === "direct" ? "Direct to Editor" : null,
    }));

    res.render("admin/projects/index", {
      pageTitle: "Manage Projects",
      activeSection: "projects",
      projects: formatted,
      counts,
      filter,
      typeFilter,
      search,
      pagination: {
        ...pager,
        hrefFor: (page) => pageHref("/admin/projects", { q: search, filter, type: typeFilter }, page),
      },
      formatStatus,
      formatMoney: (v) => `₹${Number(v || 0).toFixed(2)}`,
    });
  },
);

// --- Admin: View single project ---

workflowRouter.get(
  "/admin/projects/:id",
  requireDb,
  requireAuth,
  requireAdmin,
  async (req, res) => {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      req.flash("error", "Project not found.");
      return res.redirect("/admin/projects");
    }

    const project = await Project.findById(id)
      .populate("assignedEditor", "name email availability upiId")
      .populate("createdBy", "name")
      .populate("manager", "name email")
      .populate("ownerAdmin", "name email")
      .populate("payment.editor.paidBy", "name")
      .populate("clientRef", "name");

    if (!project) {
      req.flash("error", "Project not found.");
      return res.redirect("/admin/projects");
    }

    const [editors, projectNotifications, admins] = await Promise.all([
      User.find({ role: "editor", isActive: true }).sort({ name: 1 }).lean(),
      Notification.find({ project: project._id })
        .sort({ createdAt: -1 })
        .limit(10)
        .lean(),
      req.user.role === "owner"
        ? User.find({ role: "admin", isActive: true }).sort({ name: 1 }).lean()
        : Promise.resolve([]),
    ]);

    const allowedTransitions = getAllowedTransitions(project.status);

    const profit = getProfit(project);

    res.render("admin/projects/show", {
      pageTitle: `${project.projectName} - Project Details`,
      activeSection: "projects",
      project,
      editors,
      admins,
      allowedTransitions,
      projectNotifications,
      profit,
      commission: getCommissionState(project),
      formatStatus,
      getBadgeColor,
      formatMoney: (v) => `₹${Number(v || 0).toFixed(2)}`,
    });
  },
);

// --- Admin: Transition project status ---

workflowRouter.post(
  "/admin/projects/:id/transition",
  requireDb,
  requireAuth,
  requireAdmin,
  async (req, res) => {
    try {
      const { id } = req.params;
      const { toStatus, notes } = req.body;

      if (!mongoose.isValidObjectId(id)) {
        req.flash("error", "Project not found.");
        return res.redirect("/admin/projects");
      }

      const project = await Project.findById(id);
      if (!project) {
        req.flash("error", "Project not found.");
        return res.redirect("/admin/projects");
      }

      if (!isValidStatus(toStatus)) {
        req.flash("error", `Invalid status: ${toStatus}`);
        return res.redirect(`/admin/projects/${id}`);
      }

      if (!canTransition(project.status, toStatus)) {
        req.flash("error", `Cannot transition from "${formatStatus(project.status)}" to "${formatStatus(toStatus)}".`);
        return res.redirect(`/admin/projects/${id}`);
      }

      if (toStatus === "assigned" && !project.assignedEditor) {
        req.flash("error", "Assign an editor before marking as assigned.");
        return res.redirect(`/admin/projects/${id}`);
      }

      const fromStatus = project.status;
      const action = getTimelineAction(fromStatus, toStatus);

      if (toStatus === "completed") {
        project.completedAt = new Date();
      } else if (fromStatus === "completed" && toStatus === "ongoing") {
        project.completedAt = null;
      }

      project.status = toStatus;
      project.activityTimeline.push({
        action,
        user: req.user._id,
        userName: req.user.name,
        previousStatus: fromStatus,
        newStatus: toStatus,
        notes: String(notes || "").trim(),
      });

      await project.save();

      if (project.assignedEditor) {
        await updateEditorAvailability(project.assignedEditor, User, Project);
      }

      if (fromStatus === "completed" && toStatus === "ongoing" && project.assignedEditor) {
        await createNotification({
          recipient: project.assignedEditor,
          recipientRole: "editor",
          project: project._id,
          title: `Project reopened: "${project.projectName}"`,
          message: `${req.user.name} reopened this project. Please continue working on it.`,
          type: "reopened",
          actionUrl: `/editor/projects/${project._id}`,
        });
      }

      await broadcastDashboardUpdate(project);

      await broadcastProjectCounts(await getDashboardCounts(Project));

      req.flash("success", `Project moved to "${formatStatus(toStatus)}".`);
      return res.redirect(`/admin/projects/${id}`);
    } catch (err) {
      console.error("Transition error:", err);
      req.flash("error", "Something went wrong. Please try again.");
      return res.redirect(`/admin/projects/${id}`);
    }
  },
);

// --- Admin: Assign/reassign editor ---

workflowRouter.post(
  "/admin/projects/:id/assign",
  requireDb,
  requireAuth,
  requireAdmin,
  async (req, res) => {
    try {
      const { id } = req.params;
      const { editorId } = req.body;

      if (!mongoose.isValidObjectId(id)) {
        req.flash("error", "Project not found.");
        return res.redirect("/admin/projects");
      }

      const project = await Project.findById(id);
      if (!project) {
        req.flash("error", "Project not found.");
        return res.redirect("/admin/projects");
      }

      if (project.status !== "pending_assignment") {
        req.flash("error", "Editor can only be assigned to unassigned projects.");
        return res.redirect(`/admin/projects/${id}`);
      }

      if (!mongoose.isValidObjectId(editorId)) {
        req.flash("error", "Invalid editor selection.");
        return res.redirect(`/admin/projects/${id}`);
      }

      const editor = await User.findOne({ _id: editorId, role: "editor", isActive: true });
      if (!editor) {
        req.flash("error", "Editor not found or inactive.");
        return res.redirect(`/admin/projects/${id}`);
      }

      if (editor.availability === "on_leave") {
        const notif = await createNotification({
          recipientRole: "admin",
          project: project._id,
          title: `Assignment blocked: "${project.projectName}"`,
          message: `${editor.name} is on leave`,
          type: "assignment_blocked",
          actionUrl: `/admin/projects/${project._id}`,
        });
        req.flash("error", `${editor.name} is on leave. Project remains unassigned.`);
        return res.redirect(`/admin/projects/${id}`);
      }

      const previousEditorId = project.assignedEditor;
      const fromStatus = project.status;
      project.assignedEditor = editor._id;
      // Default the field from the editor's specialization ONLY if the project has no field yet
      if (!project.field || String(project.field).trim() === "") {
        project.field = normalizeField(editor.specialization);
      }
      project.status = "assigned";

      project.activityTimeline.push({
        action: "Assigned",
        user: req.user._id,
        userName: req.user.name,
        previousStatus: fromStatus,
        newStatus: "assigned",
        notes: `Assigned to ${editor.name}`,
      });

      await project.save();
      await updateEditorAvailability(editor._id, User, Project);
      await notifyProjectAssigned(project, editor);
      await broadcastDashboardUpdate(project);

      req.flash("success", `Project assigned to ${editor.name}.`);
      return res.redirect(`/admin/projects/${id}`);
    } catch (err) {
      console.error("Assign error:", err);
      req.flash("error", "Something went wrong. Please try again.");
      return res.redirect(`/admin/projects/${id}`);
    }
  },
);

// --- Admin: Send feedback (submitted → ongoing) ---

workflowRouter.post(
  "/admin/projects/:id/feedback",
  requireDb,
  requireAuth,
  requireAdmin,
  async (req, res) => {
    try {
      const { id } = req.params;
      if (!mongoose.isValidObjectId(id)) {
        return res.status(400).json({ error: "Invalid project id." });
      }

      const project = await Project.findById(id);
      if (!project) {
        return res.status(404).json({ error: "Project not found." });
      }

      if (project.status !== "submitted") {
        return res.status(400).json({ error: "Only submitted projects can receive feedback." });
      }

      const { comment, driveLink, timestamp } = req.body;
      const latestSubmission = project.submissions?.length > 0
        ? project.submissions[project.submissions.length - 1]
        : null;

      const feedbackEntry = {
        versionRef: latestSubmission ? latestSubmission.version : null,
        comment: String(comment || "").trim(),
        driveLink: String(driveLink || "").trim(),
        timestamp: String(timestamp || "").trim(),
        createdBy: req.user._id,
        createdAt: new Date(),
      };

      project.feedback.push(feedbackEntry);

      const fromStatus = project.status;
      project.status = "ongoing";
      project.activityTimeline.push({
        action: "Feedback Added",
        user: req.user._id,
        userName: req.user.name,
        previousStatus: fromStatus,
        newStatus: "ongoing",
        notes: comment ? `V${feedbackEntry.versionRef}: ${comment}` : `Feedback provided for version ${feedbackEntry.versionRef}`,
      });

      await project.save();
      await broadcastDashboardUpdate(project);
      await notifyFeedbackAdded(project, feedbackEntry, req.user);

      res.json({ success: true });
    } catch (err) {
      console.error("Feedback error:", err);
      res.status(500).json({ error: "Failed to send feedback." });
    }
  },
);

// --- Admin: Complete project (submitted → completed) ---

workflowRouter.post(
  "/admin/projects/:id/complete",
  requireDb,
  requireAuth,
  requireAdmin,
  async (req, res) => {
    try {
      const { id } = req.params;
      if (!mongoose.isValidObjectId(id)) {
        return res.status(400).json({ error: "Invalid project id." });
      }

      const project = await Project.findById(id);
      if (!project) {
        return res.status(404).json({ error: "Project not found." });
      }

      if (project.status !== "submitted") {
        return res.status(400).json({ error: "Only submitted projects can be completed." });
      }

      const fromStatus = project.status;
      project.status = "completed";
      project.completedAt = new Date();

      project.activityTimeline.push({
        action: "Completed",
        user: req.user._id,
        userName: req.user.name,
        previousStatus: fromStatus,
        newStatus: "completed",
        notes: "Project completed",
      });

      await project.save();

      if (project.assignedEditor) {
        await updateEditorAvailability(project.assignedEditor, User, Project);
      }

      await broadcastDashboardUpdate(project);

      await createNotification({
        recipientRole: "editor",
        project: project._id,
        title: `Project completed: "${project.projectName}"`,
        message: "Your project has been marked as complete.",
        type: "completed",
        actionUrl: `/editor/projects/${project._id}`,
      });

      res.json({ success: true, projectId: project._id });
    } catch (err) {
      console.error("Complete error:", err);
      res.status(500).json({ error: "Failed to complete project." });
    }
  },
);

// --- Admin: Mark payment done (completed projects only) ---

workflowRouter.post(
  "/admin/projects/:id/payment-done/:who",
  requireDb,
  requireAuth,
  requireAdmin,
  async (req, res) => {
    try {
      const { id, who } = req.params;
      if (who !== "admin" && who !== "editor") {
        return res.status(400).json({ error: "Invalid payment target." });
      }
      if (who === "admin" && req.user.role !== "owner") {
        return res.status(403).json({ error: "Only the Owner can mark payment to Admin." });
      }
      if (!mongoose.isValidObjectId(id)) {
        return res.status(400).json({ error: "Invalid project id." });
      }

      const project = await Project.findById(id);
      if (!project) {
        return res.status(404).json({ error: "Project not found." });
      }

      let options = {};
      if (who === "editor") {
        const permission = evaluateEditorPaymentPermission(req.user, project);
        if (!permission.allowed) {
          return res.status(permission.status).json({ error: permission.error });
        }
        options = {
          actualPayer: permission.actualPayer,
          // The Owner override note is mandatory and exact; never trust a
          // client-supplied replacement for it.
          note: permission.override
            ? OWNER_OVERRIDE_NOTE
            : String(req.body?.note || "").trim(),
        };
      }

      const result = await markPayoutPaid(project, req.user, who, options);
      if (!result.ok) {
        return res.status(result.status || 400).json({ error: result.error });
      }

      res.json({ success: true });
    } catch (err) {
      console.error("Payment done error:", err);
      res.status(500).json({ error: "Failed to mark payment as done." });
    }
  },
);

// --- Admin: Edit project details ---

workflowRouter.get(
  "/admin/projects/:id/edit",
  requireDb,
  requireAuth,
  requireAdmin,
  async (req, res) => {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      req.flash("error", "Project not found.");
      return res.redirect("/admin/projects");
    }

    const project = await Project.findById(id)
      .populate("assignedEditor", "name email")
      .populate("clientRef", "name")
      .lean();

    if (!project) {
      req.flash("error", "Project not found.");
      return res.redirect("/admin/projects");
    }

    const formData = await getProjectFormData(req);

    res.render("admin/projects/form", {
      pageTitle: `Edit ${project.projectName}`,
      activeSection: "projects",
      mode: "edit",
      project,
      ...formData,
    });
  },
);

workflowRouter.post(
  "/admin/projects/:id/edit",
  requireDb,
  requireAuth,
  requireAdmin,
  async (req, res) => {
    try {
      const { id } = req.params;
      if (!mongoose.isValidObjectId(id)) {
        req.flash("error", "Project not found.");
        return res.redirect("/admin/projects");
      }

      const project = await Project.findById(id);
      if (!project) {
        req.flash("error", "Project not found.");
        return res.redirect("/admin/projects");
      }

      const {
        clientName,
        projectName,
        type,
        field,
        assetsFolderLink,
        projectFilesLink,
        priority,
        dueDate,
        notes,
        paymentAmount,
        clientAmount,
        editorAmount,
        assignedEditor,
        supervisor,
        commissionRateType,
        commissionRateValue,
      } = req.body;

      // Owner-only supervisor + commission update. Admin edits ignore these
      // fields entirely. Legacy ownerAssignment:null counts as owner-direct.
      let supervisorPlan = null;
      if (req.user.role === "owner") {
        const supervisorRaw = String(supervisor ?? "").trim();
        if (supervisorRaw === "" || supervisorRaw === "owner") {
          supervisorPlan = { manager: null };
        } else {
          if (!mongoose.isValidObjectId(supervisorRaw)) {
            req.flash("error", "Invalid Manager selection.");
            return res.redirect(`/admin/projects/${id}/edit`);
          }
          const manager = await User.findOne({ _id: supervisorRaw, role: "admin", isActive: true });
          if (!manager) {
            req.flash("error", "Selected Manager is inactive or no longer available.");
            return res.redirect(`/admin/projects/${id}/edit`);
          }
          try {
            normalizeCommissionInput(
              { rateType: commissionRateType, rateValue: commissionRateValue },
              { formMode: true },
            );
          } catch (err) {
            if (!(err instanceof CommissionError)) throw err;
            req.flash("error", err.message);
            return res.redirect(`/admin/projects/${id}/edit`);
          }
          supervisorPlan = { manager };
        }
      }

      const canEditDetails = req.user.role === "owner" || req.user.role === "admin" || !project.ownerAssignment;

      if (canEditDetails) {
        if (!clientName || !clientName.trim()) {
          req.flash("error", "Client name is required.");
          return res.redirect(`/admin/projects/${id}/edit`);
        }
        if (!projectName || !projectName.trim()) {
          req.flash("error", "Project name is required.");
          return res.redirect(`/admin/projects/${id}/edit`);
        }
      }

      if (canEditDetails) {
        project.client = {
          name: String(clientName || project.client?.name || "").trim(),
        };
        project.projectName = String(projectName || project.projectName || "").trim();
        project.type = normalizeProjectType(type || project.type);
        project.field = normalizeField(field);
        project.assetsFolderLink = String(assetsFolderLink || project.assetsFolderLink || "").trim();
        project.projectFilesLink = String(projectFilesLink || project.projectFilesLink || "").trim();
        project.priority = priority || project.priority || "medium";
        project.dueDate = dueDate || project.dueDate || null;
        project.notes = String(notes || project.notes || "").trim();
      } else {
        // Backward compatibility: legacy projects without a type default to "Short"
        project.type = project.type || "Short";
      }

      if (supervisorPlan) {
        if (supervisorPlan.manager) {
          const managerId = String(supervisorPlan.manager._id);
          project.manager = managerId;
          project.ownerAdmin = managerId;
          project.ownerAssignment = "admin";
          project.payment.editor.responsiblePayer = "manager";
          project.payment.editor.responsibleManager = managerId;
          try {
            applyCommission(
              project,
              { rateType: commissionRateType, rateValue: commissionRateValue },
              req.user._id,
              { formMode: true },
            );
          } catch (err) {
            if (!(err instanceof CommissionError)) throw err;
            req.flash("error", err.message);
            return res.redirect(`/admin/projects/${id}/edit`);
          }
        } else {
          project.manager = null;
          project.ownerAdmin = null;
          project.ownerAssignment = "direct";
          project.payment.editor.responsiblePayer = "owner";
          project.payment.editor.responsibleManager = null;
          // Unpaid commission configuration is cleared with the supervisor;
          // paid records stay intact for the manager who was actually paid.
          if (project.managerCommission && project.managerCommission.status !== "paid") {
            project.managerCommission.manager = null;
            project.managerCommission.rateType = "unconfirmed";
            project.managerCommission.rateValue = null;
            project.managerCommission.amount = null;
            project.managerCommission.amountConfirmed = false;
            project.managerCommission.status = "pending";
            project.managerCommission.paidAt = null;
            project.managerCommission.paidBy = null;
          }
        }
      }

      if (!isPayoutPaid(project, "editor")) {
        if (req.user.role === "owner") {
          const ca = Number(clientAmount);
          project.payment.clientAmount = isNaN(ca) ? (project.payment.clientAmount || 0) : ca;
          project.payment.amount = project.payment.clientAmount;
          const ea = Number(editorAmount);
          if (!isNaN(ea)) setEditorAmount(project, ea);
        } else if (req.user.role === "admin") {
          const pa = Number(paymentAmount);
          project.payment.clientAmount = isNaN(pa) ? (project.payment.clientAmount || 0) : pa;
          project.payment.amount = project.payment.clientAmount;
          const ea = Number(editorAmount);
          setEditorAmount(project, isNaN(ea) ? getEditorAmount(project) : ea);
        } else {
          const pa = Number(paymentAmount);
          project.payment.amount = isNaN(pa) ? 0 : pa;
          project.payment.clientAmount = project.payment.amount;
        }
      }

      const previousEditorId = String(project.assignedEditor || "");
      const newEditorId = String(assignedEditor || "");
      if (newEditorId && newEditorId !== previousEditorId) {
        if (!mongoose.isValidObjectId(newEditorId)) {
          req.flash("error", "Invalid editor selection.");
          return res.redirect(`/admin/projects/${id}/edit`);
        }
        const editor = await User.findOne({ _id: newEditorId, role: "editor", isActive: true });
        if (!editor) {
          req.flash("error", "Editor not found or inactive.");
          return res.redirect(`/admin/projects/${id}/edit`);
        }
        project.assignedEditor = newEditorId;
        // ponytail: edit bypasses /assign's on_leave/busy capacity gate — reassigning an existing project is not first assignment
        if (previousEditorId) {
          await updateEditorAvailability(previousEditorId, User, Project);
        }
        await updateEditorAvailability(newEditorId, User, Project);
        await notifyProjectAssigned(project, editor);
      }

      project.activityTimeline.push({
        action: "Updated",
        user: req.user._id,
        userName: req.user.name,
        previousStatus: project.status,
        newStatus: project.status,
        notes: "Project details updated",
      });

      await project.save();
      await broadcastDashboardUpdate(project);

      req.flash("success", "Project updated.");
      return res.redirect(`/admin/projects/${id}`);
    } catch (err) {
      console.error("========== PROJECT EDIT ERROR ==========");
      console.error("Error name:", err.name);
      console.error("Error message:", err.message);
      if (err.errors) {
        for (const [field, e] of Object.entries(err.errors)) {
          console.error(`  Field "${field}":`, e.message, e.kind, e.value);
        }
      }
      console.error("Stack trace:", err.stack);
      req.flash("error", "Something went wrong. Please try again.");
      return res.redirect(`/admin/projects/${req.params.id}/edit`);
    }
  },
);

// --- Admin: Delete project ---

workflowRouter.post(
  "/admin/projects/:id/delete",
  requireDb,
  requireAuth,
  requireAdmin,
  async (req, res) => {
    try {
      const { id } = req.params;
      if (!mongoose.isValidObjectId(id)) {
        req.flash("error", "Project not found.");
        return res.redirect("/admin/projects");
      }

      const project = await Project.findById(id);
      if (!project) {
        req.flash("error", "Project not found.");
        return res.redirect("/admin/projects");
      }

      if (project.assignedEditor) {
        const editorId = project.assignedEditor._id || project.assignedEditor;
        await updateEditorAvailability(editorId, User, Project);
      }

      if (project.clientRef) {
        await Client.updateOne({ _id: project.clientRef }, { $pull: { projects: project._id } });
      }

      await Notification.deleteMany({ project: id });
      await Project.deleteOne({ _id: id });
      await broadcastProjectCounts(await getDashboardCounts(Project));
      req.flash("success", "Project deleted.");
      return res.redirect("/admin/projects");
    } catch (err) {
      console.error("Delete error:", err);
      req.flash("error", "Something went wrong. Please try again.");
      return res.redirect("/admin/projects");
    }
  },
);

// --- Editor: View assigned projects ---

workflowRouter.get(
  "/editor/projects",
  requireDb,
  requireAuth,
  requireEditor,
  async (req, res) => {
    try {
      const editorId = req.user._id;
      const tabStatuses = {
        assigned: ["assigned"],
        ongoing: ["ongoing", "submitted"],
        completed: ["completed"],
      };
      const currentTab = tabStatuses[req.query.tab] ? req.query.tab : "assigned";

      const [statusRows, total] = await Promise.all([
        Project.aggregate([
          { $match: { assignedEditor: editorId } },
          { $group: { _id: "$status", count: { $sum: 1 } } },
        ]),
        Project.countDocuments({ assignedEditor: editorId, status: { $in: tabStatuses[currentTab] } }),
      ]);

      const pager = paginate(total, parsePage(req.query.page));

      const projects = await Project.find({ assignedEditor: editorId, status: { $in: tabStatuses[currentTab] } })
        .populate("clientRef", "name")
        .sort({ priority: -1, createdAt: -1, _id: -1 })
        .skip(pager.skip)
        .limit(pager.pageSize)
        .lean();

      const formatted = projects.map((p) => ({
        ...p,
        clientName: p.clientRef?.name || p.client?.name || p.clientName || "",
        editorAmount: getEditorAmount(p),
        statusLabel: formatStatus(p.status),
        badgeColor: getBadgeColor(p.status),
      }));
      formatted.forEach((p) => {
        if (p.payment) {
          delete p.payment.clientAmount;
          delete p.payment.amount;
        }
      });

      const tabCounts = { assigned: 0, ongoing: 0, completed: 0 };
      const tabForStatus = { assigned: "assigned", ongoing: "ongoing", submitted: "ongoing", completed: "completed" };
      for (const row of statusRows) {
        const tab = tabForStatus[row._id];
        if (tab) tabCounts[tab] += row.count;
      }

      res.render("editor/projects/index", {
        pageTitle: "My Projects",
        activeSection: "projects",
        currentTab,
        projects: formatted,
        tabCounts,
        pagination: {
          ...pager,
          hrefFor: (page) => pageHref("/editor/projects", { tab: currentTab }, page),
        },
        formatStatus,
        formatMoney: (v) => `₹${Number(v || 0).toFixed(2)}`,
      });
    } catch (err) {
      console.error("Editor projects error:", err);
      req.flash("error", "Something went wrong.");
      return res.redirect("/editor/projects");
    }
  },
);

// --- Editor: View single project ---

workflowRouter.get(
  "/editor/projects/:id",
  requireDb,
  requireAuth,
  requireEditor,
  async (req, res) => {
    try {
      const { id } = req.params;
      if (!mongoose.isValidObjectId(id)) {
        req.flash("error", "Project not found.");
        return res.redirect("/editor/projects");
      }

      const project = await Project.findById(id)
        .populate("assignedEditor", "name email")
        .populate("feedback.createdBy", "name")
        .populate("clientRef", "name");

      if (!project || String(project.assignedEditor?._id || project.assignedEditor) !== String(req.user._id)) {
        req.flash("error", "Project not found.");
        return res.redirect("/editor/projects");
      }

      if (project.payment) {
        delete project.payment.clientAmount;
        delete project.payment.amount;
      }
      project.editorAmount = getEditorAmount(project);

      const allowedTransitions = getAllowedTransitions(project.status);

      res.render("editor/projects/show", {
        pageTitle: `${project.projectName} - Project Details`,
        activeSection: "projects",
        project,
        allowedTransitions,
        formatStatus,
        getBadgeColor,
        formatMoney: (v) => `₹${Number(v || 0).toFixed(2)}`,
      });
    } catch (err) {
      console.error("Editor project detail error:", err);
      req.flash("error", "Something went wrong.");
      return res.redirect("/editor/projects");
    }
  },
);

// --- Editor: Transition project status ---

workflowRouter.post(
  "/editor/projects/:id/transition",
  requireDb,
  requireAuth,
  requireEditor,
  async (req, res) => {
    try {
      const { id } = req.params;
      const { toStatus, notes } = req.body;

      if (!mongoose.isValidObjectId(id)) {
        req.flash("error", "Project not found.");
        return res.redirect("/editor/projects");
      }

      const project = await Project.findById(id);
      if (!project || String(project.assignedEditor) !== String(req.user._id)) {
        req.flash("error", "Project not found.");
        return res.redirect("/editor/projects");
      }

      if (!isValidStatus(toStatus)) {
        req.flash("error", `Invalid status: ${toStatus}`);
        return res.redirect(`/editor/projects/${id}`);
      }

      if (!canTransition(project.status, toStatus)) {
        req.flash("error", `Cannot transition from "${formatStatus(project.status)}" to "${formatStatus(toStatus)}".`);
        return res.redirect(`/editor/projects/${id}`);
      }

      const editorOnly = ["ongoing", "submitted"];
      if (!editorOnly.includes(toStatus)) {
        req.flash("error", "Editors cannot make this transition.");
        return res.redirect(`/editor/projects/${id}`);
      }

      const fromStatus = project.status;
      const action = getTimelineAction(fromStatus, toStatus);

      project.status = toStatus;

      project.activityTimeline.push({
        action,
        user: req.user._id,
        userName: req.user.name,
        previousStatus: fromStatus,
        newStatus: toStatus,
        notes: String(notes || "").trim(),
      });

      await project.save();

      if (project.assignedEditor) {
        await updateEditorAvailability(project.assignedEditor, User, Project);
      }

      await broadcastDashboardUpdate(project);

      if (toStatus === "ongoing") {
        await notifyProjectAccepted(project, req.user);
      }

      req.flash("success", `Project moved to "${formatStatus(toStatus)}".`);
      return res.redirect(`/editor/projects/${id}`);
    } catch (err) {
      console.error("Editor transition error:", err);
      req.flash("error", "Something went wrong. Please try again.");
      return res.redirect(`/editor/projects/${id}`);
    }
  },
);

// --- Editor: Accept project (assigned → ongoing) ---

workflowRouter.post(
  "/editor/projects/:id/accept",
  requireDb,
  requireAuth,
  requireEditor,
  async (req, res) => {
    try {
      const { id } = req.params;
      if (!mongoose.isValidObjectId(id)) {
        return res.status(400).json({ error: "Invalid project id." });
      }

      const project = await Project.findById(id);
      if (!project || String(project.assignedEditor) !== String(req.user._id)) {
        return res.status(404).json({ error: "Project not found." });
      }

      if (project.status !== "assigned") {
        return res.status(400).json({ error: "Project is not in assignable status." });
      }

      project.status = "ongoing";
      project.activityTimeline.push({
        action: "Accepted",
        user: req.user._id,
        userName: req.user.name,
        previousStatus: "assigned",
        newStatus: "ongoing",
        notes: "Project accepted by editor",
      });

      await project.save();
      await updateEditorAvailability(project.assignedEditor, User, Project);
      await broadcastDashboardUpdate(project);
      await notifyProjectAccepted(project, req.user);

      res.json({ success: true, project: { _id: project._id, status: project.status } });
    } catch (err) {
      console.error("Accept error:", err);
      res.status(500).json({ error: "Failed to accept project." });
    }
  },
);

// --- Editor: Submit project (ongoing → submitted, with versioned submission) ---

workflowRouter.post(
  "/editor/projects/:id/submit",
  requireDb,
  requireAuth,
  requireEditor,
  async (req, res) => {
    try {
      const { id } = req.params;
      if (!mongoose.isValidObjectId(id)) {
        return res.status(400).json({ error: "Invalid project id." });
      }

      const project = await Project.findById(id);
      if (!project || String(project.assignedEditor) !== String(req.user._id)) {
        return res.status(404).json({ error: "Project not found." });
      }

      if (project.status !== "ongoing" && project.status !== "submitted") {
        return res.status(400).json({ error: "Only ongoing projects can be submitted." });
      }

      const { driveLinkPrimary, driveLinkSecondary, description } = req.body;
      const primary = String(driveLinkPrimary || "").trim();
      const secondary = String(driveLinkSecondary || "").trim();
      if (!primary) {
        return res.status(400).json({ error: "Primary drive link is required for submission." });
      }

      if (project.status === "submitted") {
        // ponytail: reuse submit endpoint to update the latest submission — same version, no version bump, no status change
        const latest = project.submissions[project.submissions.length - 1];
        if (!latest) {
          return res.status(400).json({ error: "No submission to edit." });
        }
        latest.driveLinkPrimary = primary;
        latest.driveLinkSecondary = secondary;
        latest.driveLink = primary;
        latest.description = String(description || "").trim();
        latest.submittedAt = new Date();
        project.activityTimeline.push({
          action: "Updated",
          user: req.user._id,
          userName: req.user.name,
          previousStatus: "submitted",
          newStatus: "submitted",
          notes: `Version ${latest.version} submission updated`,
        });
        await project.save();
        await broadcastDashboardUpdate(project);
        return res.json({ success: true, project: { _id: project._id, status: project.status, version: latest.version } });
      }

      const version = (project.submissions?.length || 0) + 1;

      project.submissions.push({
        version,
        driveLinkPrimary: primary,
        driveLinkSecondary: secondary,
        driveLink: primary,
        description: String(description || "").trim(),
        submittedBy: req.user._id,
        submittedAt: new Date(),
      });

      const fromStatus = project.status;
      project.status = "submitted";
      project.activityTimeline.push({
        action: "Submission Uploaded",
        user: req.user._id,
        userName: req.user.name,
        previousStatus: fromStatus,
        newStatus: "submitted",
        notes: `Version ${version}`,
      });

      await project.save();
      await broadcastDashboardUpdate(project);

      await createNotification({
        recipientRole: "admin",
        project: project._id,
        title: `Submission received: "${project.projectName}"`,
        message: `Version ${version} submitted by ${req.user.name}`,
        type: "submitted",
        actionUrl: `/admin/projects/${project._id}`,
      });

      res.json({ success: true, project: { _id: project._id, status: project.status, version } });
    } catch (err) {
      console.error("Submit error:", err);
      res.status(500).json({ error: "Failed to submit project." });
    }
  },
);

// --- Editor: My Assets (read-only view of client reference assets) ---

workflowRouter.get(
  "/editor/assets",
  requireDb,
  requireAuth,
  requireEditor,
  async (req, res) => {
    try {
      const editorId = req.user._id;

      const projects = await Project.find({ assignedEditor: editorId })
        .populate("clientRef", "name assets")
        .sort({ createdAt: -1 })
        .lean();

      const clientMap = {};
      for (const p of projects) {
        if (!p.clientRef) continue;
        const cid = String(p.clientRef._id);
        if (!clientMap[cid]) {
          clientMap[cid] = {
            client: p.clientRef,
            statuses: [],
            seen: {},
          };
        }
        if (!clientMap[cid].seen[p.status]) {
          clientMap[cid].seen[p.status] = true;
          clientMap[cid].statuses.push(p.status);
        }
      }

      const clientAssets = Object.values(clientMap).map((entry) => ({
        client: entry.client,
        statuses: entry.statuses,
      }));

      res.render("editor/assets", {
        pageTitle: "My Assets",
        activeSection: "assets",
        clientAssets,
        formatStatus,
        getBadgeColor,
      });
    } catch (err) {
      console.error("Editor assets error:", err);
      req.flash("error", "Something went wrong.");
      return res.redirect("/editor/projects");
    }
  },
);

// --- Editor: Profile (self-service UPI update) ---

workflowRouter.get(
  "/editor/profile",
  requireDb,
  requireAuth,
  requireEditor,
  async (req, res) => {
    const editor = await User.findById(req.user._id).lean();
    const bankDetails = serializeBankDetailsForDisplay(editor.bankDetails);
    // Remove the encrypted payload before the template can see it; only the
    // masked projection is passed forward.
    delete editor.bankDetails;

    res.render("editor/profile", {
      pageTitle: "My Profile",
      activeSection: "profile",
      editor,
      bankDetails,
      bankDetailsUpdatedAt: editor.bankDetailsUpdatedAt || null,
    });
  },
);

workflowRouter.post(
  "/editor/profile",
  requireDb,
  requireAuth,
  requireEditor,
  async (req, res) => {
    try {
      const { name, upiId, clearBankDetails } = req.body;
      const editor = await User.findById(req.user._id);

      if (name && String(name).trim()) {
        editor.name = String(name).trim();
      }
      editor.upiId = String(upiId || "").trim();

      // Bank details are always scoped to the authenticated editor; there is no
      // route parameter that could point at another user.
      const bankInput = {
        accountNumber: req.body?.accountNumber,
        accountHolderName: req.body?.accountHolderName,
        ifscCode: req.body?.ifscCode,
        bankName: req.body?.bankName,
        mobileNumber: req.body?.mobileNumber,
      };
      const { errors, values } = validateBankDetails(bankInput);
      if (errors.length) {
        if (req.accepts("json")) return res.json({ success: false, error: errors[0] });
        req.flash("error", errors[0]);
        return res.redirect("/editor/profile");
      }
      const storageError = describeBankStorageRequirement(values);
      if (storageError) {
        if (req.accepts("json")) return res.json({ success: false, error: storageError });
        req.flash("error", storageError);
        return res.redirect("/editor/profile");
      }
      applyBankDetails(editor, values, { clearAll: String(clearBankDetails || "") === "1" });

      await editor.save();

      if (req.accepts("json")) {
        return res.json({
          success: true,
          bankDetails: serializeBankDetailsForDisplay(editor.bankDetails),
        });
      }
      req.flash("success", "Profile updated.");
      return res.redirect("/editor/profile");
    } catch (err) {
      console.error("Profile update error:", err);
      if (req.accepts("json")) {
        return res.json({ success: false, error: "Failed to update profile." });
      }
      req.flash("error", "Failed to update profile.");
      return res.redirect("/editor/profile");
    }
  },
);

// --- Editor: Earnings ---

workflowRouter.get(
  "/editor/earnings",
  requireDb,
  requireAuth,
  requireEditor,
  async (req, res) => {
    try {
      const projects = await Project.find({
        assignedEditor: req.user._id,
        status: "completed",
      })
        .populate("clientRef", "name")
        .sort({ completedAt: -1 })
        .lean();

      const rows = projects.map((p) => {
        const editorAmount = getEditorAmount(p);
        const amount = editorAmount;
        const isPaid = isPayoutPaid(p, "editor");
        return {
          _id: p._id,
          projectName: p.projectName,
          clientName: p.clientRef?.name || p.client?.name || p.clientName || "",
          completedAt: p.completedAt,
          completedAtFormatted: p.completedAt
            ? new Date(p.completedAt).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })
            : "—",
          amount,
          paymentStatus: isPaid ? "paid" : "pending",
          paidAtFormatted: p.payment?.editor?.paidAt
            ? new Date(p.payment.editor.paidAt).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })
            : "—",
        };
      });

      const completedCount = rows.length;
      const totalEarnings = rows.reduce((s, p) => s + p.amount, 0);
      const pendingPayments = rows.filter((p) => p.paymentStatus === "pending").length;
      const paidAmount = rows.filter((p) => p.paymentStatus === "paid").reduce((s, p) => s + p.amount, 0);
      const unpaidAmount = totalEarnings - paidAmount;

      res.render("editor/earnings", {
        pageTitle: "My Earnings",
        rows,
        completedCount,
        totalEarnings,
        pendingPayments,
        paidAmount,
        unpaidAmount,
        formatMoney: (v) => `₹${Number(v || 0).toFixed(2)}`,
        formatStatus,
      });
    } catch (err) {
      console.error("Editor earnings error:", err);
      req.flash("error", "Something went wrong.");
      return res.redirect("/editor/projects");
    }
  },
);

// --- Notifications API ---

workflowRouter.get(
  "/api/notifications",
  requireDb,
  requireAuth,
  async (req, res) => {
    const query = {};

    if (req.user.role === "admin" || req.user.role === "owner") {
      query.$or = [
        { recipient: req.user._id },
        { recipientRole: "admin" },
      ];
    } else if (req.user.role === "editor") {
      query.$or = [
        { recipient: req.user._id },
        { recipientRole: "editor" },
      ];
    } else {
      query.recipient = req.user._id;
    }

    const notifications = await Notification.find(query)
      .sort({ createdAt: -1 })
      .limit(50)
      .populate("project", "projectName status")
      .lean();

    res.json({ notifications });
  },
);

workflowRouter.post(
  "/api/notifications/:id/read",
  requireDb,
  requireAuth,
  async (req, res) => {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ error: "Invalid notification id." });
    }

    const notif = await Notification.findById(id);
    if (!notif) {
      return res.status(404).json({ error: "Notification not found." });
    }

    const isRecipient = notif.recipient && String(notif.recipient) === String(req.user._id);
    const isRoleMatch = notif.recipientRole && notif.recipientRole === req.user.role;
    if (!isRecipient && !isRoleMatch) {
      return res.status(403).json({ error: "Forbidden." });
    }

    notif.read = true;
    notif.readAt = new Date();
    await notif.save();

    res.json({ success: true });
  },
);

workflowRouter.post(
  "/api/notifications/read-all",
  requireDb,
  requireAuth,
  async (req, res) => {
    const query = {};
    if (req.user.role === "admin" || req.user.role === "owner") {
      query.$or = [
        { recipient: req.user._id },
        { recipientRole: "admin" },
      ];
    } else if (req.user.role === "editor") {
      query.$or = [
        { recipient: req.user._id },
        { recipientRole: "editor" },
      ];
    } else {
      query.recipient = req.user._id;
    }
    query.read = false;

    await Notification.updateMany(query, { read: true, readAt: new Date() });
    res.json({ success: true });
  },
);

// --- Dashboard counts API ---

workflowRouter.get(
  "/api/projects/counts",
  requireDb,
  requireAuth,
  requireAdmin,
  async (req, res) => {
    res.json(await getDashboardCounts(Project));
  },
);

// --- Editor counts API ---

workflowRouter.get(
  "/api/editor/projects/counts",
  requireDb,
  requireAuth,
  requireEditor,
  async (req, res) => {
    res.json(await getDashboardCounts(Project, { assignedEditor: req.user._id }));
  },
);

// --- Unread notification count ---

workflowRouter.get(
  "/api/notifications/unread-count",
  requireDb,
  requireAuth,
  async (req, res) => {
    const query = { read: false };
    if (req.user.role === "admin" || req.user.role === "owner") {
      query.$or = [
        { recipient: req.user._id },
        { recipientRole: "admin" },
      ];
    } else if (req.user.role === "editor") {
      query.$or = [
        { recipient: req.user._id },
        { recipientRole: "editor" },
      ];
    } else {
      query.recipient = req.user._id;
    }

    const count = await Notification.countDocuments(query);
    res.json({ count });
  },
);

// --- Client: My Projects ---

workflowRouter.get(
  "/projects",
  requireDb,
  requireAuth,
  async (req, res) => {
    try {
      const userEmail = req.user.email.toLowerCase().trim();
      const clientRecord = await Client.findOne({ email: userEmail }).lean();
      let projects = [];
      if (clientRecord) {
        projects = await Project.find({ clientRef: clientRecord._id })
          .populate("assignedEditor", "name")
          .sort({ createdAt: -1 })
          .lean();
      } else {
        projects = await Project.find({ "client.email": userEmail })
          .populate("assignedEditor", "name")
          .sort({ createdAt: -1 })
          .lean();
      }
      const formatted = projects.map((p) => ({
        _id: p._id,
        projectName: p.projectName,
        status: p.status,
        statusLabel: formatStatus(p.status),
        badgeColor: getBadgeColor(p.status),
        editorName: p.assignedEditor?.name || "Unassigned",
        createdAt: p.createdAt,
        dueDate: p.dueDate,
        priority: p.priority,
      }));
      const ongoing = formatted.filter((p) => ["assigned", "ongoing", "submitted"].includes(p.status));
      const completed = formatted.filter((p) => p.status === "completed");
      res.render("client/projects", {
        pageTitle: "My Projects",
        activeSection: "projects",
        ongoing,
        completed,
        currentTab: req.query.tab || "ongoing",
        formatStatus,
      });
    } catch (err) {
      console.error("Client projects error:", err);
      req.flash("error", "Could not load your projects.");
      return res.redirect("/");
    }
  },
);

// --- Global search ---

workflowRouter.get(
  "/api/search",
  requireDb,
  requireAuth,
  requireAdmin,
  async (req, res) => {
    const q = String(req.query.q || "").trim().toLowerCase().slice(0, 100);
    if (!q || q.length < 2) return res.json({ projects: [], editors: [] });

    // Escape user input before it becomes a RegExp; length is capped above to
    // keep pathological patterns out of the query engine.
    const rx = new RegExp(escapeRegex(q), "i");
    const [projects, editors] = await Promise.all([
      Project.find({
        $or: [
          { projectName: rx },
          { "client.name": rx },
          { notes: rx },
        ],
      })
        .populate("assignedEditor", "name email")
        .populate("clientRef", "name")
        .sort({ priority: -1, createdAt: -1 })
        .limit(8)
        .lean(),
      User.find({
        role: "editor",
        $or: [{ name: rx }, { email: rx }],
      })
        .select("name email availability")
        .limit(5)
        .lean(),
    ]);

    res.json({
      projects: projects.map((p) => ({
        _id: p._id,
        projectName: p.projectName,
        clientName: p.clientRef?.name || p.client?.name || p.clientName || "",
        status: p.status,
        statusLabel: formatStatus(p.status),
        badgeColor: getBadgeColor(p.status),
        editor: p.assignedEditor?.name || "Unassigned",
      })),
      editors: editors.map((e) => ({
        _id: e._id,
        name: e.name,
        email: e.email,
        availability: e.availability,
      })),
    });
  },
);

// --- Editor: Tutorials (simple resource links) ---

workflowRouter.get(
  "/editor/tutorials",
  requireDb,
  requireAuth,
  requireEditor,
  async (req, res) => {
    try {
      const tutorials = await Tutorial.find().sort({ displayOrder: 1, createdAt: 1 }).lean();

      res.render("editor/tutorials/index", {
        pageTitle: "Tutorials",
        activeSection: "tutorials",
        tutorials,
      });
    } catch (err) {
      console.error("Editor tutorials error:", err);
      req.flash("error", "Something went wrong.");
      return res.redirect("/editor/projects");
    }
  },
);
