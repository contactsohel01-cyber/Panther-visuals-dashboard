import { normalizeQuery } from "./admin.js";

// Single source of truth for validating and applying Project.managerCommission
// updates. Used by the owner /commission endpoint and the project create/edit
// forms. Does not save the project; callers persist after applying.
const RATE_TYPES = ["unconfirmed", "fixed", "percentage"];
const FORM_RATE_TYPES = ["fixed", "percentage"];

export class CommissionError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = "CommissionError";
    this.status = status;
  }
}

export function normalizeCommissionInput(body = {}, { formMode = false } = {}) {
  const rawRateType = String(body.rateType ?? "").trim();
  const rateType = rawRateType === "" && !formMode ? "unconfirmed" : rawRateType;
  const allowed = formMode ? FORM_RATE_TYPES : RATE_TYPES;
  if (!allowed.includes(rateType)) {
    throw new CommissionError("Invalid commission rate type.", 400);
  }

  const rateValueRaw = String(body.rateValue ?? "").trim();
  const rateValue = rateValueRaw === "" ? null : Number(rateValueRaw);
  if (formMode && rateValue === null) {
    throw new CommissionError("Commission rate value is required.", 400);
  }
  if (rateValue !== null && (!Number.isFinite(rateValue) || rateValue < 0)) {
    throw new CommissionError("Rate value must be a non-negative number.", 400);
  }

  let amount;
  let amountConfirmed;
  if (formMode) {
    // Fixed is unambiguous, so its value doubles as the confirmed amount.
    // Percentage needs a base to compute against, so leave it unconfirmed.
    if (rateType === "fixed") {
      amount = rateValue;
      amountConfirmed = true;
    } else {
      amount = null;
      amountConfirmed = false;
    }
  } else {
    const amountRaw = String(body.amount ?? "").trim();
    amount = amountRaw === "" ? null : Number(amountRaw);
    amountConfirmed = body.amountConfirmed === "on" || body.amountConfirmed === "true";
    if (amount !== null && (!Number.isFinite(amount) || amount < 0)) {
      throw new CommissionError("Commission amount must be a non-negative number.", 400);
    }
    if (amount !== null && !amountConfirmed) {
      throw new CommissionError("Confirm the explicit commission amount before saving it.", 400);
    }
  }

  return {
    rateType,
    rateValue,
    amount,
    amountConfirmed,
    note: normalizeQuery(body.note),
  };
}

export function applyCommission(project, body, userId, options = {}) {
  const input = normalizeCommissionInput(body, options);

  if (
    project.managerCommission?.status === "paid" &&
    input.amount !== null &&
    Number(input.amount) !== Number(project.managerCommission.amount)
  ) {
    throw new CommissionError("Commission is already paid and its amount cannot be changed.", 409);
  }

  const managerId = project.manager || project.ownerAdmin || null;
  project.managerCommission = project.managerCommission || {};
  project.managerCommission.manager = managerId;
  if (!project.managerCommission.status) project.managerCommission.status = "pending";
  project.managerCommission.rateType = input.rateType;
  project.managerCommission.rateValue = input.rateValue;
  project.managerCommission.amount = input.amount;
  project.managerCommission.amountConfirmed = input.amountConfirmed && input.amount !== null;
  project.managerCommission.note = input.note;
  project.managerCommission.history = project.managerCommission.history || [];
  project.managerCommission.history.push({
    action: input.amountConfirmed ? "recorded" : "configured",
    amount: input.amountConfirmed ? input.amount : null,
    rateType: input.rateType,
    rateValue: input.rateValue,
    note: input.note,
    recordedBy: userId,
    recordedAt: new Date(),
  });

  return project.managerCommission;
}
