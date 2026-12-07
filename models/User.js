import mongoose from "mongoose";

const bankDetailsSchema = new mongoose.Schema(
  {
    accountNumberEnc: { type: String, default: "" },
    accountNumberLast4: { type: String, default: "" },
    accountHolderName: { type: String, default: "", trim: true },
    ifscCode: { type: String, default: "", trim: true, uppercase: true },
    bankName: { type: String, default: "", trim: true },
    mobileNumber: { type: String, default: "", trim: true },
  },
  { _id: false },
);

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true },
    role: { type: String, enum: ["client", "editor", "admin", "owner"], default: "client" },
    shop: { type: mongoose.Schema.Types.ObjectId, ref: "Shop", default: null },
    contactNumber: { type: String, default: "", trim: true },
    specialization: { type: String, default: "", trim: true },
    notes: { type: String, default: "", trim: true },
    upiId: { type: String, default: "", trim: true },
    availability: { type: String, enum: ["available", "busy", "on_leave"], default: "available" },
    isActive: { type: Boolean, default: true },
    disabledAt: { type: Date, default: null },
    // Optional bank details (Phase 5). The account number is stored encrypted;
    // only the last four digits are kept in clear for masking.
    bankDetails: { type: bankDetailsSchema, default: () => ({}) },
    bankDetailsUpdatedAt: { type: Date, default: null },
    resetPasswordToken: { type: String },
    resetPasswordExpires: { type: Date },
  },
  { timestamps: true }
);

export const User = mongoose.model("User", userSchema);
