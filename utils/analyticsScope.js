// Pure creator/supervision scope rules for role-isolated Analytics.
// No money maths here; route handlers use the filters to load only the rows a
// role may see, then canonical helpers compute the totals.

function idOf(value) {
  if (value && typeof value === "object") {
    if (value._id !== undefined) return value._id;
    if (value.id !== undefined) return value.id;
  }
  return value ?? null;
}

function toIdSet(ids) {
  const source = ids instanceof Set ? Array.from(ids) : ids || [];
  const set = new Set();
  for (const value of source) {
    const id = idOf(value);
    if (id !== null && id !== undefined) set.add(String(id));
  }
  return set;
}

function creatorId(project) {
  const id = idOf(project?.createdBy);
  return id === null || id === undefined ? null : String(id);
}

export function isOwnerCreated(project, ownerIds) {
  const creator = creatorId(project);
  return !!creator && toIdSet(ownerIds).has(creator);
}

export function isManagerCreated(project, managerIds) {
  const creator = creatorId(project);
  return !!creator && toIdSet(managerIds).has(creator);
}

export function isOwnLead(project, managerId) {
  if (managerId === null || managerId === undefined) return false;
  const creator = creatorId(project);
  return !!creator && creator === String(managerId);
}

export function isSupervisedBy(project, managerId) {
  if (managerId === null || managerId === undefined) return false;
  const target = String(managerId);
  const fields = [
    project?.manager,
    project?.ownerAdmin,
    project?.payment?.editor?.responsibleManager,
  ];
  return fields.some((field) => {
    const id = idOf(field);
    return id !== null && id !== undefined && String(id) === target;
  });
}

export function ownerCreatedProjectFilter(ownerIds) {
  return { createdBy: { $in: [...toIdSet(ownerIds)] } };
}

export function managerCreatedProjectFilter(managerIds) {
  return { createdBy: { $in: [...toIdSet(managerIds)] } };
}

export function managerLeadProjectFilter(managerId) {
  return { createdBy: managerId };
}

export function supervisedOwnerProjectFilter(managerId, ownerIds) {
  return {
    $and: [
      { createdBy: { $in: [...toIdSet(ownerIds)] } },
      {
        $or: [
          { manager: managerId },
          { ownerAdmin: managerId },
          { "payment.editor.responsibleManager": managerId },
        ],
      },
    ],
  };
}

export function splitOwnerAnalyticsProjects(projects, { ownerIds = [], managerIds = [] } = {}) {
  const owners = toIdSet(ownerIds);
  const managers = toIdSet(managerIds);
  const ownerCreated = [];
  const managerCreated = [];
  const otherOrLegacy = [];
  for (const project of projects || []) {
    const creator = creatorId(project);
    if (creator && owners.has(creator)) ownerCreated.push(project);
    else if (creator && managers.has(creator)) managerCreated.push(project);
    else otherOrLegacy.push(project);
  }
  return { ownerCreated, managerCreated, otherOrLegacy };
}

export function splitManagerAnalyticsProjects(projects, { managerId, ownerIds = [] } = {}) {
  const owners = toIdSet(ownerIds);
  const ownLead = [];
  const supervisedOwnerCreated = [];
  const excluded = [];
  for (const project of projects || []) {
    const creator = creatorId(project);
    if (creator && String(managerId) === creator) {
      ownLead.push(project);
    } else if (creator && owners.has(creator) && isSupervisedBy(project, managerId)) {
      supervisedOwnerCreated.push(project);
    } else {
      excluded.push(project);
    }
  }
  return { ownLead, supervisedOwnerCreated, excluded };
}
