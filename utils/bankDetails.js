import { encryptSensitive, isSensitiveStorageConfigured } from "./crypto.js";

export const IFSC_PATTERN = /^[A-Z]{4}0[A-Z0-9]{6}$/;
export const ACCOUNT_NUMBER_PATTERN = /^\d{6,20}$/;
export const INDIAN_MOBILE_PATTERN = /^[6-9]\d{9}$/;

const TEXT_LIMITS = {
  accountHolderName: 120,
  bankName: 120,
  ifscCode: 11,
  mobileNumber: 10,
};

function clean(value) {
  return String(value ?? "").trim();
}

// Validates only what was supplied. Every field is optional, so blank input is
// valid; a populated field must pass its format check.
export function validateBankDetails(input = {}) {
  const errors = [];
  const accountNumber = clean(input.accountNumber).replace(/\s+/g, "");
  const accountHolderName = clean(input.accountHolderName);
  const ifscCode = clean(input.ifscCode).toUpperCase();
  const bankName = clean(input.bankName);
  const mobileNumber = clean(input.mobileNumber).replace(/[\s-]+/g, "");

  if (accountNumber && !ACCOUNT_NUMBER_PATTERN.test(accountNumber)) {
    errors.push("Account number must be 6-20 digits.");
  }
  if (accountHolderName && accountHolderName.length > TEXT_LIMITS.accountHolderName) {
    errors.push("Account holder name is too long.");
  }
  if (ifscCode && !IFSC_PATTERN.test(ifscCode)) {
    errors.push("IFSC code must be 11 characters (e.g. HDFC0001234).");
  }
  if (bankName && bankName.length > TEXT_LIMITS.bankName) {
    errors.push("Bank name is too long.");
  }
  if (mobileNumber && !INDIAN_MOBILE_PATTERN.test(mobileNumber)) {
    errors.push("Mobile number must be a 10-digit Indian number.");
  }

  return {
    errors,
    values: { accountNumber, accountHolderName, ifscCode, bankName, mobileNumber },
  };
}

export function maskAccountNumber(last4) {
  const suffix = clean(last4);
  return suffix ? `•••• •••• ${suffix}` : "Not set";
}

// Returns a safe, display-only projection. The encrypted value and the full
// account number never leave the server.
export function serializeBankDetailsForDisplay(bankDetails) {
  const details = bankDetails || {};
  return {
    accountNumberMasked: maskAccountNumber(details.accountNumberLast4),
    accountNumberLast4: details.accountNumberLast4 || "",
    accountHolderName: details.accountHolderName || "",
    ifscCode: details.ifscCode || "",
    bankName: details.bankName || "",
    mobileNumber: details.mobileNumber || "",
    hasAccountNumber: Boolean(details.accountNumberLast4),
  };
}

export function hasAnyBankDetail(bankDetails) {
  if (!bankDetails) return false;
  return Boolean(
    bankDetails.accountNumberLast4 ||
      bankDetails.accountHolderName ||
      bankDetails.ifscCode ||
      bankDetails.bankName ||
      bankDetails.mobileNumber,
  );
}

// Applies validated bank input to a User document. A blank account number means
// "leave the stored number unchanged" because the form only ever renders the
// masked value. Explicit clearing is handled by clearBankDetails().
export function applyBankDetails(user, values, { clearAll = false } = {}) {
  if (!user.bankDetails) user.bankDetails = {};

  if (clearAll) {
    user.bankDetails = {
      accountNumberEnc: "",
      accountNumberLast4: "",
      accountHolderName: "",
      ifscCode: "",
      bankName: "",
      mobileNumber: "",
    };
    user.bankDetailsUpdatedAt = new Date();
    return;
  }

  if (values.accountNumber) {
    const normalized = values.accountNumber;
    user.bankDetails.accountNumberEnc = encryptSensitive(normalized);
    user.bankDetails.accountNumberLast4 = normalized.slice(-4);
  }

  user.bankDetails.accountHolderName = values.accountHolderName || "";
  user.bankDetails.ifscCode = values.ifscCode || "";
  user.bankDetails.bankName = values.bankName || "";
  user.bankDetails.mobileNumber = values.mobileNumber || "";
  user.bankDetailsUpdatedAt = new Date();
}

export function describeBankStorageRequirement(values) {
  if (!isSensitiveStorageConfigured() && values.accountNumber) {
    return "Bank details storage is not configured on the server. Set BANK_DETAILS_KEY before adding an account number.";
  }
  return null;
}
