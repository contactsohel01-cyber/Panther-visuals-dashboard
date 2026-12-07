import fs from "node:fs";
import path from "node:path";

const STATE_DIR = process.env.ORCHESTRATOR_STATE_DIR || path.resolve("global-orchestrator/state");

export function ensureStateDir() {
  if (!fs.existsSync(STATE_DIR)) {
    fs.mkdirSync(STATE_DIR, { recursive: true });
  }
  return STATE_DIR;
}

function dbPath(name) {
  return path.join(STATE_DIR, `${name}.json`);
}

export function readJson(name, defaultValue = null) {
  ensureStateDir();
  const file = dbPath(name);
  if (!fs.existsSync(file)) {
    return defaultValue;
  }
  try {
    const raw = fs.readFileSync(file, "utf8");
    return JSON.parse(raw);
  } catch (err) {
    console.error(`[orchestrator] Failed to read ${name}: ${err.message}`);
    return defaultValue;
  }
}

export function writeJson(name, data) {
  ensureStateDir();
  const file = dbPath(name);
  fs.writeFileSync(file, JSON.stringify(data, null, 2), "utf8");
  return true;
}

export function listKeys() {
  ensureStateDir();
  return fs.readdirSync(STATE_DIR).filter((f) => f.endsWith(".json")).map((f) => f.replace(/\.json$/, ""));
}

export function removeKey(name) {
  const file = dbPath(name);
  if (fs.existsSync(file)) {
    fs.unlinkSync(file);
    return true;
  }
  return false;
}