// @ts-check
import { COACH_DEFAULTS } from "./coach.mjs";
import { dayKey, mondayKey } from "./history.mjs";

/**
 * The efficiency score: of what a period cost, the share that did NOT go to a cold return or to carrying a conversation past the reset line.
 * It is built from the per-response timeline of `replaySession(..., { withEvents: true })` only, so a session, a day and a week can be cut exactly.
 * It is not the ledger and never feeds it. The label is `estimated`: the "over the line" part assumes the cost of re-sending the conversation
 * scales with its size and that a reset at the line would have been clean.
 *
 *   cold_i = min(cost_i, coldUSD_i)                                    the extra cost of a cold-cache return, already measured (derived)
 *   over_i = (cost_i - cold_i) * (1 - LINE / pct_i)   if not side and pct_i > LINE, else 0     (estimated)
 *   score  = round(100 * (1 - sum(cold_i + over_i) / sum(cost_i)))
 *
 * Each response's cost lands in at most one part, so the parts can be added. What it is not: a grade of the work. A short session scores 100.
 */
export const SCORE = { linePct: COACH_DEFAULTS.resetAtPct, minUSD: 1, bestOfWeeks: 8, minWeeksForBest: 4 };
export const SCORE_VERSION = 1;
/** Lower bound and name, best first. @type {[number, string][]} */
export const TIERS = [[90, "lean"], [80, "tidy"], [70, "leaky"], [0, "burning"]];

const r2 = (/** @type {number} */ n) => Math.round(n * 100) / 100;
/** @param {number} score */
export const tierOf = (score) => (TIERS.find(([min]) => score >= min) || TIERS[TIERS.length - 1])[1];

/** @typedef {{ t: number, cost: number, side?: boolean, pct?: number | null, coldUSD?: number }} ScoreEvent */

/**
 * @param {ScoreEvent[]} events
 */
export function scoreEvents(events) {
  let usd = 0;
  let coldUSD = 0;
  let overUSD = 0;
  let coldReturns = 0;
  let responsesOverLine = 0;
  for (const e of events) {
    const cost = Number(e.cost) || 0;
    if (cost <= 0) continue;
    const cold = Math.min(cost, Math.max(0, Number(e.coldUSD) || 0));
    const pct = Number(e.pct);
    const over = !e.side && pct > SCORE.linePct ? (cost - cold) * (1 - SCORE.linePct / pct) : 0;
    usd += cost;
    coldUSD += cold;
    overUSD += over;
    if (cold > 0) coldReturns += 1;
    if (over > 0) responsesOverLine += 1;
  }
  const leakUSD = coldUSD + overUSD;
  const score = usd < SCORE.minUSD ? null : Math.max(0, Math.min(100, Math.round(100 * (1 - leakUSD / usd))));
  return { usd: r2(usd), coldUSD: r2(coldUSD), overUSD: r2(overUSD), leakUSD: r2(leakUSD), score, tier: score == null ? null : tierOf(score), coldReturns, responsesOverLine, label: /** @type {"estimated"} */ ("estimated") };
}

const startOfDay = (/** @type {number} */ t, /** @type {number} */ back = 0) => {
  const d = new Date(t);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - back).getTime();
};

/**
 * @param {any[]} results replay results with timelines
 * @param {{ now?: number, days?: number }} [opts]
 */
export function buildScore(results, { now = Date.now(), days = 7 } = {}) {
  /** @type {ScoreEvent[]} */
  const all = [];
  for (const r of results) for (const e of r.timeline || []) if (e.t <= now) all.push(e);
  const between = (/** @type {number} */ from, /** @type {number} */ to) => scoreEvents(all.filter((e) => e.t >= from && e.t < to));

  const today0 = startOfDay(now);
  const tomorrow0 = startOfDay(now, -1);
  const day = (/** @type {number} */ back) => ({ date: dayKey(startOfDay(now, back) + 12 * 3600e3), ...between(startOfDay(now, back), startOfDay(now, back - 1)) });
  const dayList = Array.from({ length: Math.max(1, days) }, (_, i) => day(days - 1 - i));
  const week = between(startOfDay(now, 6), tomorrow0);
  const previousWeek = between(startOfDay(now, 13), startOfDay(now, 6));

  // the last bestOfWeeks Monday weeks, oldest first; the newest is the one in progress
  const thisMonday = new Date(mondayKey(now) + "T12:00:00").getTime();
  const weeks = Array.from({ length: SCORE.bestOfWeeks }, (_, i) => {
    const from = startOfDay(thisMonday, 7 * (SCORE.bestOfWeeks - 1 - i));
    return { weekStart: dayKey(from + 12 * 3600e3), complete: i < SCORE.bestOfWeeks - 1, ...between(from, startOfDay(from, -7)) };
  });
  const done = weeks.filter((w) => w.complete && w.score != null);
  const best = done.length >= SCORE.minWeeksForBest ? done.reduce((b, w) => (/** @type {number} */ (w.score) >= /** @type {number} */ (b.score) ? w : b)) : null;
  const biggestLeak = week.coldUSD === 0 && week.overUSD === 0 ? null : week.coldUSD >= week.overUSD ? "cold" : "over";
  const latest = [...results].filter((r) => (r.timeline || []).length).sort((a, b) => String(b.end).localeCompare(String(a.end)))[0];
  return {
    version: SCORE_VERSION,
    session: latest ? { end: String(latest.end), responses: Number(latest.responses) || 0, ...scoreEvents(latest.timeline) } : null,
    today: { date: dayKey(today0 + 12 * 3600e3), ...between(today0, tomorrow0) },
    yesterday: day(1),
    week,
    previousWeek,
    change: week.score != null && previousWeek.score != null ? week.score - previousWeek.score : null,
    days: dayList,
    weeks,
    best: best ? { weekStart: best.weekStart, score: /** @type {number} */ (best.score) } : null,
    biggestLeak: /** @type {"cold" | "over" | null} */ (biggestLeak),
    note: `The score is the share of spend that did not go to a cold return or to a conversation carried past ${SCORE.linePct}% of the window (estimated). It is not a grade of the work: a short session scores 100 because it had no room to leak, and under $${SCORE.minUSD} a period is not scored. Days are the local calendar and weeks start on Monday.`
  };
}
