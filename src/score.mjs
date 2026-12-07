// @ts-check
import { COACH_DEFAULTS } from "./coach.mjs";
import { dayKey, mondayKey } from "./history.mjs";

/**
 * The efficiency score, version 2: of what a period cost, the share that did NOT go to one of four leaks. It is built from the per-response
 * `timeline` of `replaySession(..., { withEvents: true })` only, so a session, a day and a week can be cut exactly. It is not the ledger and
 * never feeds it. The label is `estimated`: the setup and past-the-line parts assume that a fresh start would have been clean.
 *
 * Each part takes from what is left of that response's cost, in this order, so nothing is counted twice:
 *
 *   cold_i   = take(coldUSD_i)                                           the extra cost of a cold-cache return, already measured (derived)
 *   rework_i = take(rw_i)                                                this response's share of repeat edits and repeated failing commands (derived)
 *   setup_i  = take(sx x rr_i / 1e6)               main thread only      the starting context above a bare start, re-sent on this message (estimated)
 *   over_i   = take(max(0, ctx_i - sx_i - ln) x rr_i / 1e6)              the tokens past the line, at the cache-read price (estimated)
 *   score    = round(100 x (1 - sum(cold + rework + setup + over) / sum(cost)))
 *
 *   take(x)  = min(left, max(0, x)), then left -= that
 *   sx       = max(0, the session's start context - bareStartTokens), and 0 for a side thread (sx_i)
 *   ln       = the line: min(linePct of the session's window, lineTokens)
 *
 * The line is capped because 60% of a 1M window is 600k tokens: on a large window almost nothing would count as past the line. 200k is the whole
 * of a standard window, so a conversation past it is larger than a standard window could hold at all. 40k is what a start with no plugins, MCP
 * servers or long memory files comes in under. A session of under minSessionResponses main-thread responses has no score of its own, but its
 * responses count in its day and week. A response without the logged cache-read price or context cannot be scored: its session is left out and
 * counted in `skippedSessions`. What it is not: a grade of the work.
 * Version 1 (cold returns and the line only) stays as `scoreEventsV1`: a code that starts with SL1- was made with it.
 */
export const SCORE = { linePct: COACH_DEFAULTS.resetAtPct, lineTokens: COACH_DEFAULTS.resetAtTokens, minUSD: 1, bareStartTokens: 40_000, minSessionResponses: 20, bestOfWeeks: 8, minWeeksForBest: 4 };
export const SCORE_VERSION = 2;
/** Lower bound and name, best first. @type {[number, string][]} */
export const TIERS = [[85, "lean"], [70, "tidy"], [55, "leaky"], [0, "burning"]];

const r2 = (/** @type {number} */ n) => Math.round(n * 100) / 100;
/** @param {number} score */
export const tierOf = (score) => (TIERS.find(([min]) => score >= min) || TIERS[TIERS.length - 1])[1];

/** The line in tokens for a window, and how it is said in words. @param {number} windowTokens */
export const lineFor = (windowTokens) => Math.min((SCORE.linePct / 100) * windowTokens, SCORE.lineTokens > 0 ? SCORE.lineTokens : Infinity);
export const lineText = () => `${SCORE.linePct}% of the window, at most ${Math.round(SCORE.lineTokens / 1000)}k tokens`;

/**
 * @typedef {{ t: number, cost: number, side?: boolean, ctx?: number, rr?: number, rw?: number, line?: number, ln?: number, sx?: number, coldUSD?: number }} ScoreEvent
 * ctx: context tokens; rr: cache-read dollars per million tokens; rw: its share of rework in dollars; ln (or `line` in version 1): the session's line in tokens; sx: the session's starting context above a bare start
 */
/** @typedef {{ startContextTokens?: number, contextWindowTokens?: number }} ScoreSession */
/** A main-thread response can be scored only with its context, its cache-read price and its session's line (version 1). @param {ScoreEvent} e */
const scorable = (e) => !!e.side || [e.ctx, e.rr, e.line ?? e.ln].every((x) => Number.isFinite(x));
/** The starting context above a bare start, in tokens. @param {number | undefined} startContextTokens */
export const excessFor = (startContextTokens) => Math.max(0, (Number(startContextTokens) || 0) - SCORE.bareStartTokens);

/**
 * Score version 1: cold returns and the tokens past the line only. Kept to compare with a code that starts with SL1-.
 * @param {ScoreEvent[]} events
 */
export function scoreEventsV1(events) {
  let usd = 0;
  let coldUSD = 0;
  let overUSD = 0;
  let coldReturns = 0;
  let responsesOverLine = 0;
  const label = /** @type {"estimated"} */ ("estimated");
  if (events.some((e) => !scorable(e))) return { usd: r2(events.reduce((n, e) => n + (Number(e.cost) || 0), 0)), coldUSD: 0, overUSD: 0, leakUSD: 0, score: null, tier: null, coldReturns: 0, responsesOverLine: 0, label };
  for (const e of events) {
    const cost = Number(e.cost) || 0;
    if (cost <= 0) continue;
    const cold = Math.min(cost, Math.max(0, Number(e.coldUSD) || 0));
    const over = e.side ? 0 : Math.min(cost - cold, (Math.max(0, /** @type {number} */ (e.ctx) - /** @type {number} */ (e.line ?? e.ln)) * /** @type {number} */ (e.rr)) / 1e6);
    usd += cost;
    coldUSD += cold;
    overUSD += over;
    if (cold > 0) coldReturns += 1;
    if (over > 0) responsesOverLine += 1;
  }
  const leakUSD = coldUSD + overUSD;
  const score = usd < SCORE.minUSD ? null : Math.max(0, Math.min(100, Math.round(100 * (1 - leakUSD / usd))));
  return { usd: r2(usd), coldUSD: r2(coldUSD), overUSD: r2(overUSD), leakUSD: r2(leakUSD), score, tier: score == null ? null : tierOf(score), coldReturns, responsesOverLine, label };
}

/** Every response, side thread or not, needs its context and its cache-read price; its session's line comes with the event or the session. @param {ScoreEvent} e @param {boolean} haveLine */
const scorableV2 = (e, haveLine) => [e.ctx, e.rr].every((x) => Number.isFinite(x)) && (haveLine || Number.isFinite(e.ln));

/**
 * Score version 2. `session` is given when the events are one session: it supplies the line and the excess when an event has no `ln` or `sx`,
 * and it switches on the minimum of main-thread responses. A day or a week passes events that carry their own `ln` and `sx`.
 * @param {ScoreEvent[]} events
 * @param {ScoreSession | null} [session]
 */
export function scoreEvents(events, session = null) {
  const label = /** @type {"estimated"} */ ("estimated");
  const total = r2(events.reduce((n, e) => n + (Number(e.cost) || 0), 0));
  const sessionLine = session ? lineFor(Number(session.contextWindowTokens) || 200_000) : NaN;
  const sessionExcess = session ? excessFor(session.startContextTokens) : 0;
  if (events.some((e) => !scorableV2(e, !!session))) return { usd: total, coldUSD: 0, reworkUSD: 0, setupUSD: 0, overUSD: 0, leakUSD: 0, score: null, tier: null, coldReturns: 0, responsesOverLine: 0, label, reason: /** @type {string | null} */ ("The log has no cache-read price or context for some responses, so this cannot be scored.") };
  let usd = 0;
  let coldUSD = 0;
  let reworkUSD = 0;
  let setupUSD = 0;
  let overUSD = 0;
  let coldReturns = 0;
  let responsesOverLine = 0;
  let mainResponses = 0;
  for (const e of events) {
    if (!e.side) mainResponses += 1;
    const cost = Number(e.cost) || 0;
    if (cost <= 0) continue;
    let left = cost;
    const take = (/** @type {number} */ x) => {
      const got = Math.min(left, Math.max(0, Number.isFinite(x) ? x : 0));
      left -= got;
      return got;
    };
    const rr = /** @type {number} */ (e.rr);
    const sx = e.side ? 0 : Number.isFinite(e.sx) ? /** @type {number} */ (e.sx) : sessionExcess;
    const ln = Number.isFinite(e.ln) ? /** @type {number} */ (e.ln) : sessionLine;
    const cold = take(Number(e.coldUSD));
    const rework = take(Number(e.rw));
    const setup = take((sx * rr) / 1e6);
    const over = take((Math.max(0, /** @type {number} */ (e.ctx) - sx - ln) * rr) / 1e6);
    usd += cost;
    coldUSD += cold;
    reworkUSD += rework;
    setupUSD += setup;
    overUSD += over;
    if (cold > 0) coldReturns += 1;
    if (over > 0) responsesOverLine += 1;
  }
  const leakUSD = coldUSD + reworkUSD + setupUSD + overUSD;
  /** @type {string | null} */
  let reason = null;
  if (usd < SCORE.minUSD) reason = `Under $${SCORE.minUSD} of spend: too little work to score.`;
  else if (session && mainResponses < SCORE.minSessionResponses) reason = `Under ${SCORE.minSessionResponses} responses: too short to score. It still counts in its day and week.`;
  const score = reason ? null : Math.max(0, Math.min(100, Math.round(100 * (1 - leakUSD / usd))));
  return { usd: r2(usd), coldUSD: r2(coldUSD), reworkUSD: r2(reworkUSD), setupUSD: r2(setupUSD), overUSD: r2(overUSD), leakUSD: r2(leakUSD), score, tier: score == null ? null : tierOf(score), coldReturns, responsesOverLine, label, reason };
}

/** The four leaks, in the order a tie is settled. */
export const LEAKS = /** @type {const} */ (["cold", "over", "setup", "rework"]);
/** The largest of the four leaks of a period, or null when there is none. @param {{ coldUSD: number, reworkUSD: number, setupUSD: number, overUSD: number }} p */
export const biggestLeakOf = (p) => {
  const usd = { cold: p.coldUSD, over: p.overUSD, setup: p.setupUSD, rework: p.reworkUSD };
  const top = LEAKS.reduce((b, k) => (usd[k] > usd[b] ? k : b), /** @type {"cold" | "over" | "setup" | "rework"} */ ("cold"));
  return usd[top] > 0 ? top : null;
};

const startOfDay =(/** @type {number} */ t, /** @type {number} */ back = 0) => {
  const d = new Date(t);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - back).getTime();
};

/**
 * @param {any[]} results replay results with timelines
 * @param {{ now?: number, days?: number, period?: { from: number, to: number, prevFrom: number, prevTo: number } | null }} [opts]
 */
export function buildScore(results, { now = Date.now(), days = 7, period = null } = {}) {
  /** @type {ScoreEvent[]} */
  const all = [];
  let skippedSessions = 0;
  /** @type {Map<any, ScoreEvent[]>} */
  const bySession = new Map();
  for (const r of results) {
    // new objects: the cached results are never written into
    const ln = lineFor(Number(r.contextWindowTokens) || 200_000);
    const sx = excessFor(r.spendBreakdown?.startContextTokens);
    const evs = (r.timeline || []).map((/** @type {any} */ e) => ({ ...e, ln, sx }));
    if (evs.some((/** @type {ScoreEvent} */ e) => !scorableV2(e, true))) {
      skippedSessions += 1;
      continue;
    }
    bySession.set(r, evs);
    for (const e of evs) if (e.t <= now) all.push(e);
  }
  const between = (/** @type {number} */ from, /** @type {number} */ to) => scoreEvents(all.filter((e) => e.t >= from && e.t < to));

  const today0 = startOfDay(now);
  const tomorrow0 = startOfDay(now, -1);
  const day = (/** @type {number} */ back) => ({ date: dayKey(startOfDay(now, back) + 12 * 3600e3), ...between(startOfDay(now, back), startOfDay(now, back - 1)) });
  const dayList = Array.from({ length: Math.max(1, days) }, (_, i) => day(days - 1 - i));
  // `period` (from parsePeriod: local midnights, `to` exclusive) replaces the last 7 days and the 7 days before them; with none, nothing changes
  const week = period ? between(period.from, period.to) : between(startOfDay(now, 6), tomorrow0);
  const previousWeek = period ? between(period.prevFrom, period.prevTo) : between(startOfDay(now, 13), startOfDay(now, 6));
  const winFrom = period ? period.from : startOfDay(now, 6);
  const winTo = period ? period.to : tomorrow0;
  let windowSessions = 0;
  for (const evs of bySession.values()) if (evs.some((e) => e.t >= winFrom && e.t < winTo && e.t <= now)) windowSessions += 1;

  // the last bestOfWeeks Monday weeks, oldest first; the newest is the one in progress
  const thisMonday = new Date(mondayKey(now) + "T12:00:00").getTime();
  const weeks = Array.from({ length: SCORE.bestOfWeeks }, (_, i) => {
    const from = startOfDay(thisMonday, 7 * (SCORE.bestOfWeeks - 1 - i));
    return { weekStart: dayKey(from + 12 * 3600e3), complete: i < SCORE.bestOfWeeks - 1, ...between(from, startOfDay(from, -7)) };
  });
  const done = weeks.filter((w) => w.complete && w.score != null);
  const best = done.length >= SCORE.minWeeksForBest ? done.reduce((b, w) => (/** @type {number} */ (w.score) >= /** @type {number} */ (b.score) ? w : b)) : null;
  const biggestLeak = biggestLeakOf(week);
  const latest = [...bySession.keys()].filter((r) => (r.timeline || []).length).sort((a, b) => String(b.end).localeCompare(String(a.end)))[0];
  const skipped = skippedSessions ? ` ${skippedSessions} session${skippedSessions === 1 ? " is" : "s are"} left out: the log has no cache-read price for ${skippedSessions === 1 ? "it" : "them"}.` : "";
  return {
    version: SCORE_VERSION,
    skippedSessions,
    session: latest ? { end: String(latest.end), responses: Number(latest.responses) || 0, ...scoreEvents(/** @type {ScoreEvent[]} */ (bySession.get(latest)), { startContextTokens: latest.spendBreakdown?.startContextTokens, contextWindowTokens: latest.contextWindowTokens }) } : null,
    today: { date: dayKey(today0 + 12 * 3600e3), ...between(today0, tomorrow0) },
    yesterday: day(1),
    week,
    windowSessions,
    previousWeek,
    change: week.score != null && previousWeek.score != null ? week.score - previousWeek.score : null,
    days: dayList,
    weeks,
    best: best ? { weekStart: best.weekStart, score: /** @type {number} */ (best.score) } : null,
    biggestLeak,
    note: `The score is the share of spend that did not go to a cold return, repeated work, a heavy starting context or a conversation carried past ${lineText()} (estimated). It is not a grade of the work. Under $${SCORE.minUSD} a period is not scored, and a session of under ${SCORE.minSessionResponses} responses has no score of its own.${skipped} Days are the local calendar and weeks start on Monday.`
  };
}

/**
 * Your last 7 days under score version 1, to compare with a code that starts with SL1-. Same window as `buildScore(...).week`.
 * @param {any[]} results replay results with timelines
 * @param {{ now?: number }} [opts]
 */
export function buildWeekV1(results, { now = Date.now() } = {}) {
  const from = startOfDay(now, 6);
  const to = startOfDay(now, -1);
  /** @type {ScoreEvent[]} */
  const all = [];
  for (const r of results) {
    const ln = lineFor(Number(r.contextWindowTokens) || 200_000);
    const evs = (r.timeline || []).map((/** @type {any} */ e) => ({ ...e, ln }));
    if (evs.some((/** @type {ScoreEvent} */ e) => !scorable(e))) continue;
    for (const e of evs) if (e.t >= from && e.t < to && e.t <= now) all.push(e);
  }
  return scoreEventsV1(all);
}
