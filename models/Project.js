import mongoose from "mongoose";

const clientSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  notes: { type: String, default: "" },
}, { _id: false });

const submissionSchema = new mongoose.Schema({
  version: { type: Number, required: true },
  driveLinkPrimary: { type: String, default: "", trim: true },
  driveLinkSecondary: { type: String, default: "", trim: true },
  driveLink: { type: String, default: "", trim: true },
  description: { type: String, default: "" },
  submittedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  submittedAt: { type: Date, default: Date.now },
}, { _id: true });

// Virtual for backward compatibility - returns primary link or legacy driveLink
submissionSchema.virtual("primaryLink").get(function() {
  return this.driveLinkPrimary || this.driveLink;
});

const feedbackSchema = new mongoose.Schema({
  versionRef: { type: Number, default: null },
  comment: { type: String, default: "" },
  driveLink: { type: String, default: "" },
  timestamp: { type: String, default: "" },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  createdAt: { type: Date, default: Date.now },
}, { _id: true });

const payoutSchema = new mongoose.Schema({
  status: { type: String, enum: ["pending", "paid"], default: "pending" },
  paidAt: { type: Date, default: null },
  paidBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
}, { _id: false });

// Audit entries for the editor payout. The payout itself stays the single
// source of truth in payment.editor.status/paidAt/paidBy; history is additive.
const editorPaymentHistorySchema = new mongoose.Schema(
  {
    amount: { type: Number, default: 0, min: 0 },
    action: { type: String, enum: ["recorded", "paid"], default: "paid" },
    actualPayer: { type: String, enum: ["owner", "manager", null], default: null },
    note: { type: String, default: "" },
    recordedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    recordedAt: { type: Date, default: Date.now },
  },
  { _id: true },
);

// Editor payouts carry responsibility/attribution on top of the legacy payout
// fields. Defaults keep every historical project readable without migration.
const editorPayoutSchema = new mongoose.Schema(
  {
    status: { type: String, enum: ["pending", "paid"], default: "pending" },
    paidAt: { type: Date, default: null },
    paidBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    responsiblePayer: { type: String, enum: ["owner", "manager"], default: "owner" },
    responsibleManager: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    actualPayer: { type: String, enum: ["owner", "manager", null], default: null },
    note: { type: String, default: "" },
    history: { type: [editorPaymentHistorySchema], default: [] },
  },
  { _id: false },
);

const paymentSchema = new mongoose.Schema({
  amount: { type: Number, default: 0, min: 0 },
  clientAmount: { type: Number, default: 0, min: 0 },
  editorAmount: { type: Number, default: 0, min: 0 },
  upiId: { type: String, default: "" },
  admin: { type: payoutSchema, default: () => ({}) },
  editor: { type: editorPayoutSchema, default: () => ({}) },
}, { _id: false });

const commissionHistorySchema = new mongoose.Schema(
  {
    action: { type: String, enum: ["configured", "recorded", "paid"], default: "recorded" },
    amount: { type: Number, default: null },
    rateType: { type: String, default: "unconfirmed" },
    rateValue: { type: Number, default: null },
    note: { type: String, default: "" },
    recordedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    recordedAt: { type: Date, default: Date.now },
  },
  { _id: true },
);

// Project-specific Manager commission. Deliberately rate-agnostic: no amount is
// ever derived until the Owner confirms a calculation method and records one.
const managerCommissionSchema = new mongoose.Schema(
  {
    manager: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    rateType: { type: String, enum: ["unconfirmed", "fixed", "percentage"], default: "unconfirmed" },
    rateValue: { type: Number, default: null, min: 0 },
    amount: { type: Number, default: null, min: 0 },
    amountConfirmed: { type: Boolean, default: false },
    status: { type: String, enum: ["pending", "paid"], default: "pending" },
    paidAt: { type: Date, default: null },
    paidBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    note: { type: String, default: "" },
    history: { type: [commissionHistorySchema], default: [] },
  },
  { _id: false },
);

const timelineEntrySchema = new mongoose.Schema(
  {
    action: {
      type: String,
      enum: [
        "Project Created",
        "Assigned",
        "Accepted",
        "Submission Uploaded",
        "Feedback Added",
        "Completed",
        "Reopened",
        "Payment Done",
        "Payment made to Admin",
        "Payment made to Editor",
        "Updated",
      ],
      required: true,
    },
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    userName: { type: String, default: "" },
    previousStatus: { type: String, default: "" },
    newStatus: { type: String, default: "" },
    notes: { type: String, default: "" },
  },
  { timestamps: true },
);

const projectSchema = new mongoose.Schema(
  {
    client: { type: clientSchema, default: () => ({ name: "" }) },
    clientRef: { type: mongoose.Schema.Types.ObjectId, ref: "Client", default: null },
    projectName: { type: String, required: true, trim: true },
    type: {
      type: String,
      enum: ["Short", "Long"],
      default: "Short",
      required: true,
    },
    assignedEditor: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    // Manager (technical role "admin") attributed to this project. `ownerAdmin`
    // remains for backward compatibility; new writes keep both in sync.
    manager: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    managerCommission: { type: managerCommissionSchema, default: () => ({}) },
    editorAmount: { type: Number, default: 0, min: 0 },
    field: {
      type: String,
      default: "",
      trim: true,
    },
    assetsFolderLink: { type: String, default: "" },
    projectFilesLink: { type: String, default: "" },
    priority: {
      type: String,
      enum: ["low", "medium", "high", "urgent"],
      default: "medium",
    },
    dueDate: { type: Date, default: null },
    notes: { type: String, default: "" },
    status: {
      type: String,
      enum: [
        "pending_assignment",
        "assigned",
        "ongoing",
        "submitted",
        "completed",
      ],
      default: "pending_assignment",
    },
    submissions: { type: [submissionSchema], default: [] },
    feedback: { type: [feedbackSchema], default: [] },
    payment: { type: paymentSchema, default: () => ({}) },
    activityTimeline: { type: [timelineEntrySchema], default: [] },
    ownerAssignment: { type: String, enum: ["admin", "direct", null], default: null },
    ownerAdmin: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    completedAt: { type: Date, default: null },
    receivedDate: { type: Date, default: Date.now },
  },
  { timestamps: true },
);

projectSchema.index({ status: 1 });
projectSchema.index({ assignedEditor: 1, status: 1 });
projectSchema.index({ priority: 1, createdAt: -1 });
projectSchema.index({ type: 1, status: 1 });
projectSchema.index({ field: 1, status: 1 });
projectSchema.index({ field: 1, assignedEditor: 1 });

export const Project = mongoose.model("Project", projectSchema);
