// Deterministic synthetic dataset for the performance harness.
// Shape mirrors production usage (all statuses, payment combinations, overdue
// and upcoming deadlines, submissions, feedback, timeline history) so query
// plans and counts are comparable between benchmark runs.
//
// Never points at a real database: the caller supplies an in-memory Mongoose
// connection. Contains no credentials and no production identifiers.

const STATUSES = ["pending_assignment", "assigned", "ongoing", "submitted", "completed"];
const PRIORITIES = ["low", "medium", "high", "urgent"];
const FIELDS = ["Motion Graphics", "Video Editing", "3D Animation"];
const TIMELINE_ACTIONS = ["Project Created", "Assigned", "Accepted", "Submission Uploaded", "Feedback Added", "Completed"];

const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;

export const DEFAULT_PASSWORD = "benchpass";

export function makeProject(i, { editors, clientIds, hash }) {
  const status = STATUSES[i % STATUSES.length];
  const completed = status === "completed";
  const editorId = editors[i % editors.length]._id;
  const clientIndex = i % clientIds.length;
  const now = Date.now();

  const activityTimeline = TIMELINE_ACTIONS.map((action, t) => ({
    action,
    user: editorId,
    userName: editors[i % editors.length].name,
    previousStatus: t === 0 ? "" : STATUSES[Math.max(0, i % STATUSES.length)],
    newStatus: status,
    notes: t === 0 ? "Project created" : "",
    createdAt: new Date(now - (i * 37 + t) * HOUR),
    updatedAt: new Date(now - (i * 37 + t) * HOUR),
  }));

  const submissions = [0, 1, 2].map((s) => ({
    version: s + 1,
    driveLinkPrimary: `https://drive.example/file/bench-${i}-v${s + 1}`,
    driveLinkSecondary: s > 0 ? `https://drive.example/file/bench-${i}-v${s + 1}-alt` : "",
    driveLink: `https://drive.example/file/bench-${i}-v${s + 1}`,
    description: "Benchmark submission description",
    submittedBy: editorId,
    submittedAt: new Date(now - (i * 11 + s) * HOUR),
  }));

  const feedback = [0, 1].map((f) => ({
    versionRef: f + 1,
    comment: "Please adjust the intro pacing and colour grade.",
    driveLink: `https://drive.example/file/feedback-${i}-${f}`,
    timestamp: "00:12",
    createdBy: editorId,
    createdAt: new Date(now - (i * 7 + f) * HOUR),
  }));

  const editorAmount = 1500 + (i % 9) * 250;
  const clientAmount = 4000 + (i % 7) * 500;

  return {
    client: { name: `Client ${String(clientIndex + 1).padStart(2, "0")}`, notes: "" },
    clientRef: clientIds[clientIndex],
    projectName: `Benchmark Project ${String(i + 1).padStart(4, "0")} — Product Launch Edit`,
    type: i % 2 === 0 ? "Short" : "Long",
    assignedEditor: status === "pending_assignment" ? null : editorId,
    editorAmount,
    field: FIELDS[i % FIELDS.length],
    assetsFolderLink: `https://drive.example/folder/assets-${i}`,
    projectFilesLink: `https://drive.example/folder/files-${i}`,
    priority: PRIORITIES[i % PRIORITIES.length],
    // Spread due dates so roughly a quarter are overdue and the rest upcoming.
    dueDate: new Date(now + ((i % 40) - 10) * DAY),
    notes: "Benchmark notes",
    status,
    submissions: completed || status === "submitted" ? submissions : submissions.slice(0, 1),
    feedback: completed || status === "submitted" ? feedback : [],
    payment: {
      amount: clientAmount,
      clientAmount,
      editorAmount,
      upiId: editors[i % editors.length].upiId || "",
      // Admin-side collection is mostly settled; editor-side payouts vary.
      admin: { status: i % 3 === 0 ? "pending" : "paid", paidAt: i % 3 === 0 ? null : new Date(now - (i % 20) * DAY) },
      editor: {
        status: completed && i % 2 === 0 ? "paid" : "pending",
        paidAt: completed && i % 2 === 0 ? new Date(now - (i % 15) * DAY) : null,
      },
    },
    activityTimeline,
    ownerAssignment: i % 4 === 0 ? "admin" : i % 4 === 1 ? "direct" : null,
    ownerAdmin: null,
    createdBy: editors[0]._id,
    completedAt: completed ? new Date(now - (i % 30) * DAY) : null,
    receivedDate: new Date(now - (i % 60) * DAY),
    createdAt: new Date(now - i * 6 * HOUR),
    updatedAt: new Date(now - i * 3 * HOUR),
    __hash: hash,
  };
}

/**
 * Seed users, clients, projects and notifications.
 * `projects` should stay at or above the count you intend to benchmark: phases
 * are measured by adding projects through `addProjects`.
 */
export async function seedBase(models, { editors = 12, clients = 20, notifications = 300, hash }) {
  const { User, Client, Project, Notification } = models;
  const editorDocs = Array.from({ length: editors }, (_, i) => ({
    name: `Editor ${String(i + 1).padStart(2, "0")}`,
    email: `editor${i}@bench.test`,
    passwordHash: hash,
    role: "editor",
    specialization: FIELDS[i % FIELDS.length],
    availability: i % 5 === 0 ? "busy" : i % 7 === 0 ? "on_leave" : "available",
    upiId: `editor${i}@upi`,
    isActive: true,
  }));
  const inserted = await User.insertMany(editorDocs);

  const clientDocs = Array.from({ length: clients }, (_, i) => ({ name: `Client ${String(i + 1).padStart(2, "0")}` }));
  const clientInserts = await Client.insertMany(clientDocs);

  return {
    editors: inserted.map((e) => ({ _id: e._id, name: e.name, upiId: e.upiId })),
    clientIds: clientInserts.map((c) => c._id),
    Project,
    Notification,
  };
}

export async function addProjects(ctx, from, to) {
  const docs = [];
  for (let i = from; i < to; i++) {
    const doc = makeProject(i, ctx);
    delete doc.__hash;
    docs.push(doc);
  }
  // Batched insert keeps seed memory sane at 1,200+ documents.
  const batch = 200;
  for (let i = 0; i < docs.length; i += batch) {
    await ctx.Project.insertMany(docs.slice(i, i + batch));
  }
  return docs.length;
}

export async function seedNotifications(ctx, count = 300) {
  const ids = (await ctx.Project.find().select("_id").lean()).map((p) => p._id);
  if (!ids.length) return 0;
  const docs = [];
  for (let i = 0; i < count; i++) {
    docs.push({
      recipient: null,
      recipientRole: i % 2 === 0 ? "admin" : "editor",
      project: ids[i % ids.length],
      title: `Benchmark notification ${i}`,
      message: "Benchmark notification body",
      type: "status_change",
      actionUrl: `/admin/projects/${ids[i % ids.length]}`,
      channel: "in_app",
    });
  }
  await ctx.Notification.insertMany(docs);
  return docs.length;
}
