import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyCommission,
  CommissionError,
  normalizeCommissionInput,
} from "../../utils/commission.js";

function project(overrides = {}) {
  return {
    _id: "p1",
    manager: "m1",
    ownerAdmin: "m1",
    ...overrides,
  };
}

test("form fixed commission records the rate value as a confirmed pending amount", () => {
  const p = project();
  applyCommission(p, { rateType: "fixed", rateValue: "750" }, "owner1", { formMode: true });
  assert.equal(p.managerCommission.manager, "m1");
  assert.equal(p.managerCommission.rateType, "fixed");
  assert.equal(p.managerCommission.rateValue, 750);
  assert.equal(p.managerCommission.amount, 750);
  assert.equal(p.managerCommission.amountConfirmed, true);
  assert.equal(p.managerCommission.status, "pending");
  assert.equal(p.managerCommission.history.length, 1);
  assert.equal(p.managerCommission.history[0].action, "recorded");
  assert.equal(p.managerCommission.history[0].amount, 750);
});

test("form percentage commission stays configured without inventing an amount", () => {
  const p = project();
  applyCommission(p, { rateType: "percentage", rateValue: "12.5" }, "owner1", { formMode: true });
  assert.equal(p.managerCommission.rateType, "percentage");
  assert.equal(p.managerCommission.rateValue, 12.5);
  assert.equal(p.managerCommission.amount, null);
  assert.equal(p.managerCommission.amountConfirmed, false);
  assert.equal(p.managerCommission.history.length, 1);
  assert.equal(p.managerCommission.history[0].action, "configured");
  assert.equal(p.managerCommission.history[0].amount, null);
});

test("form commission requires a valid rate type and non-negative value", () => {
  assert.throws(
    () => normalizeCommissionInput({ rateType: "bogus", rateValue: "10" }, { formMode: true }),
    (err) => err instanceof CommissionError && err.status === 400,
  );
  assert.throws(
    () => normalizeCommissionInput({ rateType: "fixed", rateValue: "" }, { formMode: true }),
    (err) => err instanceof CommissionError && /required/i.test(err.message),
  );
  assert.throws(
    () => normalizeCommissionInput({ rateType: "fixed", rateValue: "-5" }, { formMode: true }),
    (err) => err instanceof CommissionError && /non-negative/i.test(err.message),
  );
});

test("endpoint commission rejects unknown rate types instead of guessing", () => {
  assert.throws(
    () => normalizeCommissionInput({ rateType: "bogus", rateValue: "10" }),
    (err) => err instanceof CommissionError && /Invalid commission rate type/i.test(err.message),
  );
});

test("paid commission amount cannot be changed", () => {
  const p = project({
    managerCommission: {
      manager: "m1",
      rateType: "fixed",
      rateValue: 500,
      amount: 500,
      amountConfirmed: true,
      status: "paid",
      history: [{ action: "paid", amount: 500 }],
    },
  });
  assert.throws(
    () => applyCommission(p, { rateType: "fixed", rateValue: "900" }, "owner1", { formMode: true }),
    (err) => err instanceof CommissionError && err.status === 409,
  );
  assert.equal(p.managerCommission.history.length, 1);
});
