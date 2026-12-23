import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const stateDir = () => process.env.SPARELIMIT_HOME || path.join(os.homedir(), ".sparelimit");
const safe = (/** @type {string} */ id) => String(id || "unknown").replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 120);

/**
 * The parsed JSON in a file, or `fallback` when it is missing or broken.
 * @param {string} file
 * @param {any} [fallback]
 * @returns {any}
 */
export function readJson(file, fallback = null) {
  try {
    return JSON.parse(withoutBom(fs.readFileSync(file, "utf8")));
  } catch {
    return fallback;
  }
}

/** Some Windows editors put an invisible mark at the start of a file; JSON.parse stops at it. */
const withoutBom = (/** @type {string} */ text) => text.replace(/^\uFEFF/, "");

/** A file of the user's that must not be written, because what is in it could not be understood. The message is for the user: it never quotes the file. */
export class UserFileError extends Error {
  constructor(/** @type {string} */ file, /** @type {string} */ problem) {
    super(`${file} ${problem}. Nothing was changed. Fix that file, then run this again.`);
    this.problem = `${file} ${problem}`;
  }
}

/**
 * The JSON object in a file that is about to be changed and written back; `{}` when there is no file or it is empty.
 * Anything else that cannot be read throws: with a fallback, as in readJson, writing it back would erase everything the user had in it.
 * @param {string} file @returns {Record<string, any>}
 */
export function readJsonToEdit(file) {
  let text;
  try {
    text = withoutBom(fs.readFileSync(file, "utf8"));
  } catch (err) {
    const code = /** @type {NodeJS.ErrnoException} */ (err).code;
    if (code === "ENOENT") return {};
    throw new UserFileError(file, `could not be read (${code})`);
  }
  if (!text.trim()) return {};
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new UserFileError(file, "could not be read: it is not valid JSON (one comment, one extra comma or one missing bracket is enough)");
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new UserFileError(file, "could not be read: it does not hold a JSON object { ... }");
  return data;
}

/** Atomic write: readers (hooks fire concurrently with the status line) never see a half-written file. */
export function writeJsonAtomic(/** @type {string} */ file, /** @type {any} */ data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file);
}

export const snapshotPath = (/** @type {string} */ sessionId) => path.join(stateDir(), "live", `${safe(sessionId)}.json`);
export const sessionStatePath = (/** @type {string} */ sessionId) => path.join(stateDir(), "state", `${safe(sessionId)}.json`);
export const auditPath = () => path.join(stateDir(), "audit.jsonl");
export const quotaLogPath = () => path.join(stateDir(), "quota-log.jsonl");
export const overridePath = () => path.join(stateDir(), "override.json");
export const probePath = () => path.join(stateDir(), "probe.json");
/** How many hook calls arrived with nothing readable in them, and when. Counts and times only. */
export const emptyCallsPath = () => path.join(stateDir(), "empty-calls.json");
export const configPath = () => path.join(stateDir(), "config.json");

export function appendJsonl(/** @type {string} */ file, /** @type {any} */ obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, JSON.stringify(obj) + "\n");
}
