import crypto from "crypto";

// AES-256-GCM for sensitive values at rest (currently bank account numbers).
// The key is supplied by the environment only. There is deliberately no
// hardcoded fallback: if the key is missing, the app refuses to store secrets
// rather than silently writing them in clear text.
const ALGORITHM = "aes-256-gcm";
const KEY_ENV = "BANK_DETAILS_KEY";

function getKey() {
  const raw = String(process.env[KEY_ENV] || "").trim();
  if (!raw) return null;

  let key;
  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    key = Buffer.from(raw, "hex");
  } else {
    key = Buffer.from(raw, "base64");
    if (key.length !== 32) key = Buffer.from(raw, "utf8");
  }
  return key.length === 32 ? key : null;
}

export function isSensitiveStorageConfigured() {
  return Boolean(getKey());
}

export function encryptSensitive(plainText) {
  const value = String(plainText ?? "");
  if (!value) return "";

  const key = getKey();
  if (!key) {
    throw new Error(
      "Sensitive storage is not configured. Set BANK_DETAILS_KEY to a 32-byte key (64 hex chars) before saving bank details.",
    );
  }

  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();

  return `v1:${iv.toString("base64")}:${tag.toString("base64")}:${encrypted.toString("base64")}`;
}

export function decryptSensitive(payload) {
  const value = String(payload ?? "");
  if (!value) return "";
  if (!value.startsWith("v1:")) {
    throw new Error("Unsupported encrypted payload format.");
  }

  const key = getKey();
  if (!key) {
    throw new Error("Sensitive storage is not configured.");
  }

  const [, ivB64, tagB64, dataB64] = value.split(":");
  if (!ivB64 || !tagB64 || !dataB64) {
    throw new Error("Malformed encrypted payload.");
  }

  const decipher = crypto.createDecipheriv(ALGORITHM, key, Buffer.from(ivB64, "base64"));
  decipher.setAuthTag(Buffer.from(tagB64, "base64"));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataB64, "base64")),
    decipher.final(),
  ]);
  return decrypted.toString("utf8");
}
