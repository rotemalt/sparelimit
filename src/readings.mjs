// @ts-check
import { fiveHourWindows, MIN_CALIBRATION_PCT } from "./planestimate.mjs";
import { DESKTOP } from "./desktopplan.mjs";

/**
 * Readings of the five-hour plan percentage, each paired with what the logs show was spent in that window up to the reading. The pairing the
 * `quota-fit` command used to do on its own; the monthly value table uses it too.
 *
 * Two sources: samples of the Claude Desktop app's own record (`{ t, fiveHourPct }`), and the calibration points you typed in
 * (`{ at, fivePct, spendFive }`). Both are held to the same range: from MIN_CALIBRATION_PCT (too near 0 to divide by) up to the Desktop
 * clamp (100 is a clamp, not a reading). A calibration point at the same moment as a sample is the same reading and is counted once.
 *
 * @typedef {{ t: number, cost: number, tok: number[] }} UsageEvent one response: when, list-price cost, and tokens [input, cache read, cache write, output]
 * @typedef {{ t: number, pct: number, usd: number, input: number, cacheRead: number, cacheWrite: number, output: number }} Reading
 * @param {{ events: UsageEvent[], samples?: { t: number, fiveHourPct: number | null }[], points?: { at: string, fivePct: number | null, spendFive: number }[] }} p
 * @returns {Reading[]}
 */
export function fiveHourReadings({ events, samples = [], points = [] }) {
  const usable = (/** @type {number | null | undefined} */ pct) => pct != null && pct >= MIN_CALIBRATION_PCT && pct <= DESKTOP.usableMax;
  const wins = fiveHourWindows(events.map((e) => e.t));
  /** @type {Reading[]} */
  const rows = [];
  const add = (/** @type {number} */ t, /** @type {number} */ pct, /** @type {number | null} */ recordedUSD) => {
    const w = wins.find((v) => t >= v.start && t < v.end);
    const a = { t, pct, usd: 0, input: 0, cacheRead: 0, cacheWrite: 0, output: 0 };
    if (w) {
      for (const e of events) {
        if (e.t < w.start || e.t > t) continue;
        a.input += e.tok[0];
        a.cacheRead += e.tok[1];
        a.cacheWrite += e.tok[2];
        a.output += e.tok[3];
        a.usd += e.cost;
      }
    } else if (recordedUSD) a.usd = recordedUSD;
    if (a.usd > 0) rows.push(a);
  };
  for (const s of samples) if (usable(s.fiveHourPct)) add(s.t, /** @type {number} */ (s.fiveHourPct), null);
  for (const p of points) {
    const t = Date.parse(p.at);
    if (!Number.isFinite(t) || !usable(p.fivePct) || rows.some((r) => Math.abs(r.t - t) < 60e3)) continue;
    add(t, /** @type {number} */ (p.fivePct), p.spendFive);
  }
  return rows.sort((a, b) => a.t - b.t);
}
