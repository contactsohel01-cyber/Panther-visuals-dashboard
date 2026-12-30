import { test } from "node:test";
import assert from "node:assert/strict";
import {
  isOwnerCreated,
  isManagerCreated,
  isOwnLead,
  isSupervisedBy,
  ownerCreatedProjectFilter,
  managerCreatedProjectFilter,
  managerLeadProjectFilter,
  supervisedOwnerProjectFilter,
  splitOwnerAnalyticsProjects,
  splitManagerAnalyticsProjects,
} from "../../utils/analyticsScope.js";

const OWNER = "owner-1";
const MANAGER_A = "manager-a";
const MANAGER_B = "manager-b";

function project(overrides = {}) {
  return {
    _id: "p1",
    createdBy: OWNER,
    manager: null,
    ownerAdmin: null,
    payment: { editor: { responsibleManager: null, responsiblePayer: "owner" } },
    ...overrides,
  };
}

test("creator role classification separates owner, manager and legacy/missing creators", () => {
  const ownerProject = project({ createdBy: { _id: OWNER } });
  const managerProject = project({ createdBy: MANAGER_A });
  const legacyProject = project({ createdBy: undefined });
  const otherProject = project({ createdBy: "editor-1" });

  assert.equal(isOwnerCreated(ownerProject, [OWNER]), true);
  assert.equal(isManagerCreated(ownerProject, [MANAGER_A]), false);
  assert.equal(isOwnerCreated(managerProject, [OWNER]), false);
  assert.equal(isManagerCreated(managerProject, [MANAGER_A]), true);
  assert.equal(isOwnerCreated(legacyProject, [OWNER]), false);
  assert.equal(isManagerCreated(legacyProject, [MANAGER_A]), false);

  const split = splitOwnerAnalyticsProjects(
    [ownerProject, managerProject, legacyProject, otherProject],
    { ownerIds: [OWNER], managerIds: [MANAGER_A, MANAGER_B] },
  );
  assert.deepEqual(split.ownerCreated.map((p) => p._id), ["p1"]);
  assert.equal(split.managerCreated.length, 1);
  assert.equal(split.managerCreated[0].createdBy, MANAGER_A);
  assert.equal(split.otherOrLegacy.length, 2);
});

test("own lead is only the manager's own createdBy, not another manager's lead", () => {
  const ownLead = project({ _id: "own", createdBy: MANAGER_A });
  const otherLead = project({ _id: "other", createdBy: MANAGER_B });
  const supervisedOwner = project({
    _id: "sup",
    createdBy: OWNER,
    manager: MANAGER_A,
    ownerAdmin: MANAGER_A,
    payment: { editor: { responsibleManager: MANAGER_A, responsiblePayer: "manager" } },
  });

  assert.equal(isOwnLead(ownLead, MANAGER_A), true);
  assert.equal(isOwnLead(otherLead, MANAGER_A), false);
  assert.equal(isOwnLead(supervisedOwner, MANAGER_A), false);

  const split = splitManagerAnalyticsProjects([ownLead, otherLead, supervisedOwner], {
    managerId: MANAGER_A,
    ownerIds: [OWNER],
  });
  assert.deepEqual(split.ownLead.map((p) => p._id), ["own"]);
  assert.deepEqual(split.supervisedOwnerCreated.map((p) => p._id), ["sup"]);
  assert.deepEqual(split.excluded.map((p) => p._id), ["other"]);
});

test("supervision predicate uses manager, ownerAdmin, or responsibleManager and not commission attribution", () => {
  const byManager = project({ manager: MANAGER_A });
  const byOwnerAdmin = project({ ownerAdmin: { _id: MANAGER_A } });
  const byResponsibleManager = project({
    payment: { editor: { responsibleManager: MANAGER_A, responsiblePayer: "owner" } },
  });
  const otherManager = project({ manager: MANAGER_B });
  const commissionOnly = project({ managerCommission: { manager: MANAGER_A } });
  const direct = project({ manager: null, ownerAdmin: null });

  assert.equal(isSupervisedBy(byManager, MANAGER_A), true);
  assert.equal(isSupervisedBy(byOwnerAdmin, MANAGER_A), true);
  // responsiblePayer is not required to be "manager".
  assert.equal(isSupervisedBy(byResponsibleManager, MANAGER_A), true);
  assert.equal(isSupervisedBy(otherManager, MANAGER_A), false);
  assert.equal(isSupervisedBy(commissionOnly, MANAGER_A), false);
  assert.equal(isSupervisedBy(direct, MANAGER_A), false);
});

test("manager scope excludes non-supervised owner projects and manager-created projects supervised by others", () => {
  const ownLead = project({ _id: "own", createdBy: MANAGER_A });
  const supervised = project({
    _id: "sup",
    createdBy: OWNER,
    manager: MANAGER_A,
    ownerAdmin: MANAGER_A,
  });
  const ownerNotSupervised = project({ _id: "owner-direct", createdBy: OWNER });
  const otherManagerLead = project({
    _id: "other-lead",
    createdBy: MANAGER_B,
    manager: MANAGER_A,
  });
  const legacy = project({ _id: "legacy", createdBy: undefined, manager: MANAGER_A });

  const split = splitManagerAnalyticsProjects(
    [ownLead, supervised, ownerNotSupervised, otherManagerLead, legacy],
    { managerId: MANAGER_A, ownerIds: [OWNER] },
  );
  assert.deepEqual(split.ownLead.map((p) => p._id), ["own"]);
  assert.deepEqual(split.supervisedOwnerCreated.map((p) => p._id), ["sup"]);
  assert.deepEqual(split.excluded.map((p) => p._id), ["owner-direct", "other-lead", "legacy"]);
});

test("Mongo filters match the pure scope rules", () => {
  assert.deepEqual(ownerCreatedProjectFilter([OWNER]), { createdBy: { $in: [OWNER] } });
  assert.deepEqual(managerCreatedProjectFilter([MANAGER_A, MANAGER_B]), {
    createdBy: { $in: [MANAGER_A, MANAGER_B] },
  });
  assert.deepEqual(managerLeadProjectFilter(MANAGER_A), { createdBy: MANAGER_A });
  assert.deepEqual(supervisedOwnerProjectFilter(MANAGER_A, [OWNER]), {
    $and: [
      { createdBy: { $in: [OWNER] } },
      {
        $or: [
          { manager: MANAGER_A },
          { ownerAdmin: MANAGER_A },
          { "payment.editor.responsibleManager": MANAGER_A },
        ],
      },
    ],
  });
});
