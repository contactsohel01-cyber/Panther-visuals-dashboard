export function redactSecrets(obj) {
  if (obj === null || obj === undefined) {
    return obj;
  }

  if (typeof obj === "string") {
    return redactString(obj);
  }

  if (Array.isArray(obj)) {
    return obj.map((item) => redactSecrets(item));
  }

  if (typeof obj === "object") {
    const result = {};
    for (const [key, value] of Object.entries(obj)) {
      const redactedKey = isSecretKey(key) ? "<REDACTED>" : key;
      result[redactedKey] = redactSecrets(value);
    }
    return result;
  }

  return obj;
}

function isSecretKey(key) {
  const secretPatterns = [
    /password/i,
    /secret/i,
    /token/i,
    /key/i,
    /credential/i,
    /uri/i,
    /connection/i,
    /api_key/i,
    /auth/i,
  ];
  return secretPatterns.some((p) => p.test(key));
}

function redactString(str) {
  let result = str;

  // Redact MongoDB URIs with credentials
  result = result.replace(
    /mongodb\+srv:\/\/[^:]+:[^@]+@/gi,
    "mongodb+srv://<REDACTED>:<REDACTED>@"
  );
  result = result.replace(/mongodb:\/\/[^:]+:[^@]+@/gi, "mongodb://<REDACTED>:<REDACTED>@");

  // Redact common secret values
  result = result.replace(/MONGODB_URI=["']?[^"'\s]+/gi, "MONGODB_URI=<REDACTED>");
  result = result.replace(/SESSION_SECRET=["']?[^"'\s]+/gi, "SESSION_SECRET=<REDACTED>");
  result = result.replace(/CLOUDINARY_API_SECRET=["']?[^"'\s]+/gi, "CLOUDINARY_API_SECRET=<REDACTED>");
  result = result.replace(/api[_-]?key["']?\s*[:=]\s*["']?[^"'\s]+/gi, "api_key=<REDACTED>");
  result = result.replace(/password["']?\s*[:=]\s*["']?[^"'\s]+/gi, "password=<REDACTED>");
  result = result.replace(/token["']?\s*[:=]\s*["']?[^"'\s]+/gi, "token=<REDACTED>");
  result = result.replace(/sk-[a-zA-Z0-9]{20,}/g, "<REDACTED>");
  result = result.replace(/ZDKyYsOEKr5j7z2X/g, "<REDACTED>");

  return result;
}