import fs from "node:fs";
import path from "node:path";

const APPROVALS_DIR = path.resolve("global-orchestrator/state");

export function ensureApprovalsDir() {
  if (!fs.existsSync(APPROVALS_DIR)) {
    fs.mkdirSync(APPROVALS_DIR, { recursive: true });
  }
  return APPROVALS_DIR;
}

export function isDestructiveOperation(operation) {
  const destructive = [
    "delete",
    "remove",
    "drop",
    "truncate",
    "deploy",
    "migrate",
    "rotate",
    "push",
    "force",
    "reset",
    "wipe",
    "clear-all",
  ];
  return destructive.some((d) => operation.toLowerCase().includes(d));
}

export function requiresApproval(operation) {
  return isDestructiveOperation(operation);
}

export function recordApproval(operation, approved, approver, reason) {
  ensureApprovalsDir();
  const timestamp = new Date().toISOString();
  const record = {
    operation,
    approved,
    approver,
    reason,
    timestamp,
    id: `${timestamp}-${Math.random().toString(36).slice(2, 10)}`,
  };

  const approvalsFile = path.join(APPROVALS_DIR, "approvals.json");
  let approvals = [];
  if (fs.existsSync(approvalsFile)) {
    try {
      approvals = JSON.parse(fs.readFileSync(approvalsFile, "utf8"));
    } catch (e) {
      approvals = [];
    }
  }
  approvals.push(record);
  fs.writeFileSync(approvalsFile, JSON.stringify(approvals, null, 2));
  return record;
}

export function checkPendingApproval(operationId) {
  const approvalsFile = path.join(APPROVALS_DIR, "approvals.json");
  if (!fs.existsSync(approvalsFile)) {
    return { pending: true, approved: false };
  }
  try {
    const approvals = JSON.parse(fs.readFileSync(approvalsFile, "utf8"));
    const record = approvals.find((a) => a.id === operationId || a.operation === operationId);
    if (!record) {
      return { pending: true, approved: false };
    }
    return { pending: false, approved: record.approved };
  } catch (e) {
    return { pending: true, approved: false };
  }
}