const ALLOWED_COMMANDS = [
  "node",
  "npm",
  "npx",
  "git",
  "ls",
  "pwd",
  "cat",
  "grep",
  "find",
  "head",
  "tail",
  "wc",
  "opencode",
  "playwright",
  "mkdir",
  "rm",
  "cp",
  "mv",
  "touch",
  "echo",
  "mkdir",
  "node --test",
  "npx playwright test",
];

const DANGEROUS_PATTERNS = [
  /rm\s+-rf\s+\//,
  /rm\s+-rf\s+\*/,
  /sudo\s+/,
  /chmod\s+/,
  /chown\s+/,
  />.*\/dev\//,
  /curl\s.*\|\s*bash/,
  /wget\s.*\|\s*bash/,
  /mkfs/,
  /dd\s/,
  />/,
  /&&.*rm/,
  /;\s*rm/,
  /DROP\s+TABLE/,
  /DELETE\s+FROM/,
  /TRUNCATE/,
];

const SENSITIVE_PATHS = [
  ".env",
  "credentials",
  "secret",
  "password",
  "token",
  "key",
  "atlas-credentials",
];

export function validateCommand(command) {
  if (!command || typeof command !== "string") {
    return { allowed: false, reason: "Empty or invalid command" };
  }

  const trimmed = command.trim();

  // Check for dangerous patterns
  for (const pattern of DANGEROUS_PATTERNS) {
    if (pattern.test(trimmed)) {
      return { allowed: false, reason: `Command matches dangerous pattern: ${pattern}` };
    }
  }

  // Extract the base command
  const baseCmd = trimmed.split(/\s+/)[0];

  // Check against allowed list
  const isAllowed = ALLOWED_COMMANDS.some((allowed) => {
    if (allowed.includes(" ")) {
      // Multi-word command like "node --test"
      return trimmed.startsWith(allowed);
    }
    return baseCmd === allowed;
  });

  if (!isAllowed) {
    return { allowed: false, reason: `Command not in allowlist: ${baseCmd}` };
  }

  // Check for sensitive paths
  for (const sensitive of SENSITIVE_PATHS) {
    if (trimmed.includes(sensitive)) {
      return { allowed: false, reason: `Command references sensitive path: ${sensitive}` };
    }
  }

  return { allowed: true, reason: "Command validated" };
}

export function validateArgs(args) {
  if (!Array.isArray(args)) {
    return { allowed: false, reason: "Args must be an array" };
  }

  for (const arg of args) {
    if (typeof arg !== "string") {
      return { allowed: false, reason: "All args must be strings" };
    }
    // Check for shell injection
    if (/[;`$|&><]/.test(arg)) {
      return { allowed: false, reason: `Arg contains shell metacharacters: ${arg}` };
    }
  }

  return { allowed: true, reason: "Args validated" };
}

export function redactSecrets(text) {
  if (!text || typeof text !== "string") {
    return text;
  }

  let redacted = text;

  // Redact common secret patterns
  redacted = redacted.replace(/MONGODB_URI=["']?[^"'\s]+/gi, "MONGODB_URI=<REDACTED>");
  redacted = redacted.replace(/SESSION_SECRET=["']?[^"'\s]+/gi, "SESSION_SECRET=<REDACTED>");
  redacted = redacted.replace(/CLOUDINARY_API_SECRET=["']?[^"'\s]+/gi, "CLOUDINARY_API_SECRET=<REDACTED>");
  redacted = redacted.replace(/api[_-]?key["']?\s*[:=]\s*["']?[^"'\s]+/gi, "api_key=<REDACTED>");
  redacted = redacted.replace(/password["']?\s*[:=]\s*["']?[^"'\s]+/gi, "password=<REDACTED>");
  redacted = redacted.replace(/token["']?\s*[:=]\s*["']?[^"'\s]+/gi, "token=<REDACTED>");
  redacted = redacted.replace(/sk-[a-zA-Z0-9]{20,}/g, "<REDACTED>");

  return redacted;
}