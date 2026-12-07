export class RequirementParser {
  parse(request) {
    if (!request || typeof request !== "string") {
      throw new Error("Request must be a non-empty string");
    }

    const trimmed = request.trim();

    return {
      request: trimmed,
      objective: this._extractObjective(trimmed),
      description: trimmed,
      affectedModules: this._identifyAffectedModules(trimmed),
      acceptanceCriteria: this._extractAcceptanceCriteria(trimmed),
      risks: this._identifyRisks(trimmed),
      securityImplications: this._identifySecurityImplications(trimmed),
      requiredTests: this._identifyRequiredTests(trimmed),
      parsedAt: new Date().toISOString(),
    };
  }

  _extractObjective(request) {
    // Simple heuristic: first sentence or first 100 chars
    const firstSentence = request.split(/[.!?]/)[0];
    if (firstSentence && firstSentence.length > 5 && firstSentence.length < 200) {
      return firstSentence.trim();
    }
    return request.substring(0, Math.min(200, request.length)).trim();
  }

  _identifyAffectedModules(request) {
    const modules = [];
    const lower = request.toLowerCase();

    const moduleKeywords = {
      routes: ["route", "endpoint", "api", "router"],
      models: ["model", "schema", "database", "mongoose"],
      middleware: ["middleware", "auth", "permission", "session"],
      utils: ["util", "helper", "function"],
      views: ["view", "template", "ejs", "page", "ui"],
      socket: ["socket", "websocket", "realtime"],
      config: ["config", "setting", "environment"],
      tests: ["test", "spec", "coverage"],
    };

    for (const [module, keywords] of Object.entries(moduleKeywords)) {
      if (keywords.some((k) => lower.includes(k))) {
        modules.push(module);
      }
    }

    return modules;
  }

  _extractAcceptanceCriteria(request) {
    const criteria = [];
    const lower = request.toLowerCase();

    if (lower.includes("test")) {
      criteria.push("All relevant tests must pass");
    }
    if (lower.includes("security") || lower.includes("secure")) {
      criteria.push("Security checks must pass");
    }
    if (lower.includes("performance") || lower.includes("fast")) {
      criteria.push("Performance must not regress");
    }
    criteria.push("No existing functionality should break");
    criteria.push("Code must follow existing patterns");

    return criteria;
  }

  _identifyRisks(request) {
    const risks = [];
    const lower = request.toLowerCase();

    if (lower.includes("database") || lower.includes("migration")) {
      risks.push("Database schema changes may affect existing data");
    }
    if (lower.includes("auth") || lower.includes("login") || lower.includes("permission")) {
      risks.push("Authentication changes may affect access control");
    }
    if (lower.includes("payment") || lower.includes("financial") || lower.includes("money")) {
      risks.push("Financial calculations must be verified");
    }
    if (lower.includes("delete") || lower.includes("remove")) {
      risks.push("Data deletion operations are irreversible");
    }

    return risks;
  }

  _identifySecurityImplications(request) {
    const implications = [];
    const lower = request.toLowerCase();

    if (lower.includes("auth") || lower.includes("login") || lower.includes("session")) {
      implications.push("Authentication/session changes - review access control");
    }
    if (lower.includes("payment") || lower.includes("financial")) {
      implications.push("Financial data - ensure encryption and validation");
    }
    if (lower.includes("file") || lower.includes("upload")) {
      implications.push("File handling - validate inputs and sanitize paths");
    }

    return implications.length > 0 ? implications.join("; ") : "No specific security implications identified";
  }

  _identifyRequiredTests(request) {
    const tests = [];
    const lower = request.toLowerCase();

    tests.push("Unit tests for changed functions");
    tests.push("Integration tests for affected routes");

    if (lower.includes("database") || lower.includes("model")) {
      tests.push("Database integration tests");
    }
    if (lower.includes("auth") || lower.includes("middleware")) {
      tests.push("Authentication and authorization tests");
    }
    if (lower.includes("payment")) {
      tests.push("Financial calculation tests");
    }

    return tests;
  }
}