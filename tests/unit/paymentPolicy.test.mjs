import { test } from "node:test";
import assert from "node:assert/strict";
import {
  evaluateEditorPaymentPermission,
  getResponsiblePayer,
  getResponsibleManagerId,
  OWNER_OVERRIDE_NOTE,
} from "../../utils/financials.js";

const owner = { _id: "owner-1", role: "owner", name: "Owner" };
const managerA = { _id: "manager-a", role: "admin", name: "Manager A" };
const managerB = { _id: "manager-b", role: "admin", name: "Manager B" };
const editor = { _id: "editor-1", role: "editor", name: "Editor" };

function completedProject(editorFields = {}) {
  return {
    _id: "project-1",
    status: "completed",
    payment: { editor: { status: "pending", ...editorFields } },
  };
}

test("owner-responsible projects can only be paid by the Owner", () => {
  const project = completedProject({ responsiblePayer: "owner" });
  const ownerDecision = evaluateEditorPaymentPermission(owner, project);
  assert.equal(ownerDecision.allowed, true);
  assert.equal(ownerDecision.actualPayer, "owner");
  assert.equal(ownerDecision.override, false);

  const managerDecision = evaluateEditorPaymentPermission(managerA, project);
  assert.equal(managerDecision.allowed, false);
  assert.equal(managerDecision.status, 403);
});

test("manager-responsible projects can be paid by the assigned Manager or Owner", () => {
  const project = completedProject({
    responsiblePayer: "manager",
    responsibleManager: "manager-a",
  });

  const assigned = evaluateEditorPaymentPermission(managerA, project);
  assert.equal(assigned.allowed, true);
  assert.equal(assigned.actualPayer, "manager");
  assert.equal(assigned.override, false);

  const otherManager = evaluateEditorPaymentPermission(managerB, project);
  assert.equal(otherManager.allowed, false);
  assert.equal(otherManager.status, 403);

  const ownerDecision = evaluateEditorPaymentPermission(owner, project);
  assert.equal(ownerDecision.allowed, true);
  assert.equal(ownerDecision.actualPayer, "owner");
  assert.equal(ownerDecision.override, true);
  assert.equal(ownerDecision.requiredNote, OWNER_OVERRIDE_NOTE);
  assert.equal(ownerDecision.requiredNote, "Payment made by Owner.");
});

test("legacy projects without responsibility default to Owner responsibility", () => {
  const project = completedProject();
  assert.equal(getResponsiblePayer(project), "owner");
  assert.equal(evaluateEditorPaymentPermission(managerA, project).allowed, false);
  assert.equal(evaluateEditorPaymentPermission(owner, project).allowed, true);
});

test("manager responsibility falls back to project manager attribution", () => {
  const project = {
    ...completedProject({ responsiblePayer: "manager" }),
    manager: "manager-b",
  };
  assert.equal(String(getResponsibleManagerId(project)), "manager-b");
  assert.equal(evaluateEditorPaymentPermission(managerB, project).allowed, true);
});

test("already-paid, incomplete, unauthenticated and editor attempts are rejected", () => {
  const paid = completedProject({ status: "paid", responsiblePayer: "manager", responsibleManager: "manager-a" });
  assert.equal(evaluateEditorPaymentPermission(managerA, paid).status, 409);

  const incomplete = { ...completedProject({ responsiblePayer: "owner" }), status: "ongoing" };
  assert.equal(evaluateEditorPaymentPermission(owner, incomplete).status, 400);

  const anonymous = evaluateEditorPaymentPermission(null, completedProject());
  assert.equal(anonymous.allowed, false);
  assert.equal(anonymous.status, 401);

  const editorDecision = evaluateEditorPaymentPermission(editor, completedProject());
  assert.equal(editorDecision.allowed, false);
  assert.equal(editorDecision.status, 403);
});
