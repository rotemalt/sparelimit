// @ts-check
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { readJson, writeJsonAtomic, stateDir } from "./state.mjs";
import { dayKey, mondayKey } from "./history.mjs";
import { SCORE, lineText } from "./score.mjs";

/**
 * Score delivery. Building the score replays every session, so a hook never builds it: like the digest, it starts a detached background build
 * (`sparelimit __refresh-score`) and reads the small file that build wrote. A line reaches the user at most once per local day, and never
 * crowds out an alert (the hook decides that). Nothing here runs on a schedule of its own.
 */
const HOUR = 3600e3;
const DAY = 24 * HOUR;
export const scorePath = () => path.join(stateDir(), "score.json");
const shownPath = () => path.join(stateDir(), "score-shown.json");
const lockPath = () => path.join(stateDir(), "score.lock");

/** @returns {{ computedAt: number, score: any } | null} */
export const readScore = () => readJson(scorePath());

/** Save a built score. The latest session is left out: it is for the command, not for the cache. @param {any} score */
export function writeScore(score, now = Date.now()) {
  const { session: _session, ...rest } = score;
  writeJsonAtomic(scorePath(), { computedAt: now, score: rest });
}
export const clearScoreLock = () => {
  try {
    fs.unlinkSync(lockPath());
  } catch {}
};

/** Start a detached background build when there is no score, it was built on an earlier local day, or it is over 6 hours old. Returns true if one was started. */
export function scheduleScore({ now = Date.now(), spawnFn = null } = {}) {
  if (process.env.SPARELIMIT_NO_REFRESH && !spawnFn) return false; // tests and CI never start background processes
  const cur = readScore();
  if (cur && dayKey(cur.computedAt) === dayKey(now) && now - cur.computedAt < 6 * HOUR) return false;
  const lock = readJson(lockPath());
  if (lock && now - lock.t < 5 * 60e3) return false;
  try {
    writeJsonAtomic(lockPath(), { t: now, pid: process.pid });
    const sparelimit = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "sparelimit.mjs");
    (spawnFn || ((/** @type {any} */ cmd, /** @type {any} */ a, /** @type {any} */ o) => spawn(cmd, a, o).unref()))(process.execPath, [sparelimit, "__refresh-score"], { detached: true, stdio: "ignore", env: process.env });
    return true;
  } catch {
    return false;
  }
}

const usd = (/** @type {number} */ n) => `$${Math.round(n).toLocaleString("en-US")}`;

/** The week that just ended, as its Monday. @param {number} now */
const lastMonday = (now) => {
  const d = new Date(mondayKey(now) + "T12:00:00");
  return dayKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() - 7, 12).getTime());
};

/** One sentence naming the week's largest leak and the command that acts on it, or "". @param {string | null} which @param {any} w the week */
const leakSentence = (which, w) => {
  if (!w) return "";
  if (which === "cold" && w.coldReturns) return ` Largest leak: ${w.coldReturns} cold return${w.coldReturns === 1 ? "" : "s"} (${usd(w.coldUSD)}); before a break of an hour or more, \`sparelimit act\`.`;
  if (which === "over" && w.responsesOverLine) return ` Largest leak: ${w.responsesOverLine.toLocaleString("en-US")} responses past the line (${lineText()}) (${usd(w.overUSD)}); start fresh near it, \`sparelimit act\`.`;
  if (which === "setup" && w.setupUSD > 0) return ` Largest leak: the starting context (${usd(w.setupUSD)}); remove what you do not use, \`sparelimit setup\`.`;
  if (which === "rework" && w.reworkUSD > 0) return ` Largest leak: rework (${usd(w.reworkUSD)}); see the files and commands, \`sparelimit why\`.`;
  return "";
};

/**
 * The one line for the user, at most once per local day, or null. Only a score built today is used (yesterday's score is not final until
 * the day is over), so the first prompt of a day starts the build and a later one shows the line. In this order of preference:
 * the best week of the last eight, once, in the week after it; otherwise yesterday's score.
 */
export function scoreLineOnce({ now = Date.now() } = {}) {
  const cur = readScore();
  if (!cur || now - cur.computedAt > 2 * DAY || dayKey(cur.computedAt) !== dayKey(now)) return null;
  const shown = readJson(shownPath(), {}) || {};
  if (shown.day === dayKey(now)) return null;
  const s = cur.score;
  if (s?.best && s.best.weekStart === lastMonday(now) && shown.bestWeek !== s.best.weekStart) {
    writeJsonAtomic(shownPath(), { ...shown, day: dayKey(now), bestWeek: s.best.weekStart });
    return `Best week of your last ${SCORE.bestOfWeeks}: ${s.best.score}. \`sparelimit card\` makes a picture of it.`;
  }
  if (s?.yesterday?.score == null) return null;
  writeJsonAtomic(shownPath(), { ...shown, day: dayKey(now) });
  const w = s.week;
  const leak = leakSentence(s.biggestLeak, w);
  return `Yesterday's score: ${s.yesterday.score}${w?.score != null ? `, this week ${w.score}` : ""}.${leak || " \`sparelimit score\`."}`;
}

/** The week's score for the digest line, like `Score 88 (+4).`, or an empty string when the cache has none. */
export function scoreForDigest({ now = Date.now() } = {}) {
  const cur = readScore();
  const w = cur?.score?.week;
  if (!cur || now - cur.computedAt > 2 * DAY || w?.score == null) return "";
  const c = cur.score.change;
  return ` Score ${w.score}${c == null ? "" : ` (${c >= 0 ? "+" : ""}${c})`}.`;
}

/** The digest line took today's slot: no score line today. @param {number} [now] */
export function holdScoreToday(now = Date.now()) {
  const shown = readJson(shownPath(), {}) || {};
  if (shown.day !== dayKey(now)) writeJsonAtomic(shownPath(), { ...shown, day: dayKey(now) });
}

export const V2_NOTICE_DAYS = 14;
export const V2_NOTICE = "This is score version 2. It counts more than version 1, so the numbers are lower: `sparelimit method score`.";

/**
 * The one line `sparelimit score` prints for the first 14 days after the upgrade to score version 2, or null. The date it was first seen is kept in
 * score-shown.json beside the other things the score has said. Nothing here is sent anywhere.
 * @param {{ now?: number }} [opts]
 */
export function scoreV2Notice({ now = Date.now() } = {}) {
  const shown = readJson(shownPath(), {}) || {};
  if (!shown.v2Since || !/^\d{4}-\d{2}-\d{2}$/.test(shown.v2Since)) {
    writeJsonAtomic(shownPath(), { ...shown, v2Since: dayKey(now) });
    return V2_NOTICE;
  }
  const since = new Date(shown.v2Since + "T12:00:00").getTime();
  const days = Math.round((new Date(dayKey(now) + "T12:00:00").getTime() - since) / DAY);
  return days >= 0 && days < V2_NOTICE_DAYS ? V2_NOTICE : null;
}
