// Pure commission-state classification shared by profit maths, reports, and
// payment-status buckets. No imports from workflow/financials so every module
// can depend on it without creating a circular import.
function personId(ref) {
  return ref?._id || ref || null;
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

// Paid confirmed manager commission for one project; pending/unconfirmed
// commissions contribute 0.
export function getPaidCommissionAmount(project) {
  const state = getCommissionState(project);
  return state.paid && Number.isFinite(state.amount) ? state.amount : 0;
}
