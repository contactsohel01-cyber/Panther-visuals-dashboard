export class SecurityChecks {
  async checkSecretsInFiles(files) {
    const findings = [];

    for (const file of files) {
      try {
        const content = typeof file === "string" ? file : file.content || "";
        const secrets = this._findSecrets(content);
        if (secrets.length > 0) {
          findings.push({
            file: typeof file === "string" ? file : file.path,
            secrets,
          });
        }
      } catch (e) {
        // Skip unreadable files
      }
    }

    return {
      safe: findings.length === 0,
      findings,
      totalFindings: findings.length,
    };
  }

  async checkCommandSafety(command, args) {
    const issues = [];

    if (!command || typeof command !== "string") {
      issues.push("No command specified");
      return { safe: false, issues };
    }

    const dangerousPatterns = [
      /rm\s+-rf/,
      /sudo/,
      /chmod/,
      /chown/,
      /curl.*\|\s*bash/,
      /wget.*\|\s*bash/,
      /DROP\s+TABLE/,
      /DELETE\s+FROM/,
      /TRUNCATE/,
    ];

    const fullCommand = command + " " + (args || []).join(" ");
    for (const pattern of dangerousPatterns) {
      if (pattern.test(fullCommand)) {
        issues.push(`Command matches dangerous pattern: ${pattern}`);
      }
    }

    return {
      safe: issues.length === 0,
      issues,
    };
  }

  _findSecrets(content) {
    const findings = [];
    const patterns = [
      { name: "MONGODB_URI with credentials", pattern: /mongodb\+srv:\/\/[^:]+:[^@]+@/g },
      { name: "SESSION_SECRET", pattern: /SESSION_SECRET\s*=\s*["']?[^"'\s]+/gi },
      { name: "CLOUDINARY_API_SECRET", pattern: /CLOUDINARY_API_SECRET\s*=\s*["']?[^"'\s]+/gi },
      { name: "Generic API key", pattern: /api[_-]?key\s*[:=]\s*["']?[^"'\s]+/gi },
      { name: "Password", pattern: /password\s*[:=]\s*["']?[^"'\s]+/gi },
      { name: "Token", pattern: /token\s*[:=]\s*["']?[^"'\s]+/gi },
      { name: "OpenAI key", pattern: /sk-[a-zA-Z0-9]{20,}/g },
    ];

    for (const { name, pattern } of patterns) {
      const matches = content.match(pattern);
      if (matches) {
        findings.push({
          type: name,
          count: matches.length,
          sample: matches[0] ? matches[0].substring(0, 50) : "",
        });
      }
    }

    return findings;
  }
}