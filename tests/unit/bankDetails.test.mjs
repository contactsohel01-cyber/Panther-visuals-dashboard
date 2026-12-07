import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import {
  applyBankDetails,
  maskAccountNumber,
  serializeBankDetailsForDisplay,
  validateBankDetails,
} from "../../utils/bankDetails.js";
import { decryptSensitive, encryptSensitive, isSensitiveStorageConfigured } from "../../utils/crypto.js";

const TEST_KEY_HEX = "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";
let previousKey;

beforeEach(() => {
  previousKey = process.env.BANK_DETAILS_KEY;
  process.env.BANK_DETAILS_KEY = TEST_KEY_HEX;
});

afterEach(() => {
  if (previousKey === undefined) delete process.env.BANK_DETAILS_KEY;
  else process.env.BANK_DETAILS_KEY = previousKey;
});

test("all bank fields are optional", () => {
  const result = validateBankDetails({});
  assert.deepEqual(result.errors, []);
  assert.equal(result.values.accountNumber, "");
});

test("valid bank details pass validation and are normalised", () => {
  const result = validateBankDetails({
    accountNumber: "1234 5678 9012",
    accountHolderName: " Test Editor ",
    ifscCode: "hdfc0001234",
    bankName: "HDFC Bank",
    mobileNumber: "98765 43210",
  });
  assert.deepEqual(result.errors, []);
  assert.equal(result.values.accountNumber, "123456789012");
  assert.equal(result.values.ifscCode, "HDFC0001234");
  assert.equal(result.values.mobileNumber, "9876543210");
  assert.equal(result.values.accountHolderName, "Test Editor");
});

test("invalid account, IFSC and mobile values are rejected without echoing values", () => {
  const result = validateBankDetails({
    accountNumber: "12ab",
    ifscCode: "BAD",
    mobileNumber: "12345",
  });
  assert.equal(result.errors.length, 3);
  assert.ok(result.errors.every((error) => !error.includes("12ab")));
  assert.ok(result.errors.every((error) => !error.includes("12345")));
});

test("account numbers are encrypted at rest and only the last four digits are stored in clear", () => {
  const user = {};
  const { values } = validateBankDetails({
    accountNumber: "123456789012",
    accountHolderName: "Test Editor",
    ifscCode: "HDFC0001234",
    bankName: "HDFC Bank",
    mobileNumber: "9876543210",
  });
  applyBankDetails(user, values);

  assert.notEqual(user.bankDetails.accountNumberEnc, "123456789012");
  assert.ok(user.bankDetails.accountNumberEnc.startsWith("v1:"));
  assert.equal(user.bankDetails.accountNumberLast4, "9012");
  assert.equal(decryptSensitive(user.bankDetails.accountNumberEnc), "123456789012");

  const display = serializeBankDetailsForDisplay(user.bankDetails);
  assert.equal(display.accountNumberMasked, "•••• •••• 9012");
  assert.equal(Object.hasOwn(display, "accountNumberEnc"), false);
  assert.equal(JSON.stringify(display).includes("123456789012"), false);
});

test("blank account number preserves the stored account; explicit clear removes it", () => {
  const user = {};
  const first = validateBankDetails({ accountNumber: "123456789012", bankName: "HDFC" });
  applyBankDetails(user, first.values);
  const originalEnc = user.bankDetails.accountNumberEnc;

  const second = validateBankDetails({ accountNumber: "", bankName: "ICICI" });
  applyBankDetails(user, second.values);
  assert.equal(user.bankDetails.accountNumberEnc, originalEnc);
  assert.equal(user.bankDetails.bankName, "ICICI");

  applyBankDetails(user, second.values, { clearAll: true });
  assert.equal(user.bankDetails.accountNumberEnc, "");
  assert.equal(user.bankDetails.accountNumberLast4, "");
  assert.equal(maskAccountNumber(""), "Not set");
});

test("saving an account number without a configured key is refused", () => {
  delete process.env.BANK_DETAILS_KEY;
  assert.equal(isSensitiveStorageConfigured(), false);
  const { values } = validateBankDetails({ accountNumber: "123456789012" });
  assert.throws(() => applyBankDetails({}, values), /BANK_DETAILS_KEY/);
});

test("encryption round-trips and tampered payloads fail", () => {
  const payload = encryptSensitive("sensitive-value");
  assert.equal(decryptSensitive(payload), "sensitive-value");
  const parts = payload.split(":");
  const tampered = [parts[0], parts[1], parts[2], Buffer.from("tampered").toString("base64")].join(":");
  assert.throws(() => decryptSensitive(tampered));
  assert.throws(() => decryptSensitive("plain-text"), /Unsupported/);
});
