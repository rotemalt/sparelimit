// @ts-check
import { dayKey } from "./history.mjs";
import { MIN_CALIBRATION_PCT } from "./planestimate.mjs";
import { DESKTOP } from "./desktopplan.mjs";

/**
 * Value, month by month: what you used each local calendar month (tokens and list-price dollars), what a million tokens cost at list price,
 * what your plan cost per million tokens used, and how many list-price dollars one point of the five-hour limit covered. Sparelimit cannot see
 * the plan's rules, so this shows the three things it can measure and leaves the judgement to the reader.
 *
 *   tokens, usd, usdPerMTok, cacheReadSharePct, paidPerMTok, valueMultiple   derived (counted and divided, nothing assumed)
 *   limit.fiveHourUSD                                                       estimated (a median of readings, each one a guess at what else drew on the plan)
 *
 * The plan price is the one given today: an earlier price is not known. The month in progress is shown as it stands and has no plan columns:
 * a part of a month is never scaled up silently.
 */
export const MONTHS = { default: 6, minReadings: 3, flagChangePct: 20 };

const r2 = (/** @type {number} */ n) => Math.round(n * 100) / 100;
const r3 = (/** @type {number} */ n) => Math.round(n * 1000) / 1000;
const median = (/** @type {number[]} */ a) => {
  const s = [...a].sort((x, y) => x - y);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null;
};
/** @param {number} t the local calendar month, "2026-11" */
export const monthKey = (t) => dayKey(t).slice(0, 7);
/** @param {string} key @param {number} back */
const monthsBack = (key, back) => {
  const [y, m] = key.split("-").map(Number);
  const d = new Date(y, m - 1 - back, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};

/**
 * @param {any[]} results replay results with timelines (each response carries `tok`)
 * @param {{ now?: number, months?: number, planUSD?: number | null, readings?: { t: number, pct: number, usd: number }[] }} [opts]
 */
export function buildMonths(results, { now = Date.now(), months = MONTHS.default, planUSD = null, readings = [] } = {}) {
  const current = monthKey(now);
  const keys = Array.from({ length: Math.max(1, months) }, (_, i) => monthsBack(current, months - 1 - i));
  const acc = new Map(keys.map((k) => [k, { usd: 0, input: 0, cacheRead: 0, cacheWrite: 0, output: 0, days: new Set(), readings: /** @type {number[]} */ ([]) }]));
  for (const r of results) {
    for (const e of r.timeline || []) {
      if (e.t > now) continue;
      const m = acc.get(monthKey(e.t));
      if (!m) continue;
      m.usd += e.cost;
      if (Array.isArray(e.tok)) {
        m.input += e.tok[0];
        m.cacheRead += e.tok[1];
        m.cacheWrite += e.tok[2];
        m.output += e.tok[3];
      }
      if (e.cost > 0) m.days.add(dayKey(e.t));
    }
  }
  for (const x of readings) {
    const m = acc.get(monthKey(x.t));
    // the same range as the calibration: far enough from 0 to divide by, below the clamp at 100
    if (m && x.usd > 0 && x.pct >= MIN_CALIBRATION_PCT && x.pct <= DESKTOP.usableMax) m.readings.push(x.usd / (x.pct / 100));
  }
  const plan = planUSD && planUSD > 0 ? planUSD : null;
  const rows = keys.map((month) => {
    const m = /** @type {NonNullable<ReturnType<typeof acc.get>>} */ (acc.get(month));
    const total = m.input + m.cacheRead + m.cacheWrite + m.output;
    const partial = month === current;
    const enough = m.readings.length >= MONTHS.minReadings;
    return {
      month,
      partial,
      days: m.days.size,
      tokens: { input: m.input, cacheRead: m.cacheRead, cacheWrite: m.cacheWrite, output: m.output, total },
      usd: r2(m.usd),
      usdPerMTok: total > 0 ? r2(m.usd / (total / 1e6)) : null,
      cacheReadSharePct: total > 0 ? Math.round((m.cacheRead / total) * 1000) / 10 : null,
      planUSD: plan && !partial ? plan : null,
      valueMultiple: plan && !partial ? r2(m.usd / plan) : null,
      paidPerMTok: plan && !partial && total > 0 ? r3(plan / (total / 1e6)) : null,
      limit: {
        readings: m.readings.length,
        fiveHourUSD: enough ? r2(/** @type {number} */ (median(m.readings))) : null,
        ...(enough ? {} : { reason: `${m.readings.length} reading${m.readings.length === 1 ? "" : "s"}: ${MONTHS.minReadings} are needed` })
      }
    };
  });
  // the latest pair of adjacent months that both have a figure and differ by at least the flag level
  /** @type {{ from: string, to: string, pct: number, fromReadings: number, toReadings: number } | null} */
  let limitChange = null;
  for (let i = rows.length - 1; i > 0 && !limitChange; i--) {
    const a = rows[i - 1].limit;
    const b = rows[i].limit;
    if (a.fiveHourUSD == null || b.fiveHourUSD == null) continue;
    const pct = Math.round(((b.fiveHourUSD - a.fiveHourUSD) / a.fiveHourUSD) * 1000) / 10;
    if (Math.abs(pct) >= MONTHS.flagChangePct) limitChange = { from: rows[i - 1].month, to: rows[i].month, pct, fromReadings: a.readings, toReadings: b.readings };
  }
  return {
    months: rows,
    planUSD: plan,
    limitChange,
    withLimit: rows.filter((r) => r.limit.fiveHourUSD != null).length,
    note: `Tokens and dollars are counted from your logs (derived); dollars are API-equivalent at list price. Months are the local calendar. The plan price is the one you gave today, an earlier price is not known, and the month in progress has no plan columns. The 5-hour column is the median of the list-price spend in a window divided by the share of the limit the app showed (estimated); it needs ${MONTHS.minReadings} readings in a month.`
  };
}

const usd = (/** @type {number} */ n) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const mTok = (/** @type {number} */ n) => `${Math.round(n / 1e6).toLocaleString("en-US")}M`;
const monthName = (/** @type {string} */ key) => new Date(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1, 1).toLocaleString("en-US", { month: "long" });

/**
 * The table and what follows it, as text.
 * @param {ReturnType<typeof buildMonths>} m
 */
export function renderMonthsText(m) {
  const cols = ["month", "tokens", "list price", "$ per M tokens", "used / paid", "plan cost per M tokens", "5-hour limit covered"];
  const body = m.months.map((r) => {
    const limit = r.limit.fiveHourUSD != null ? `${usd(r.limit.fiveHourUSD)} (${r.limit.readings} readings)` : r.limit.readings ? `(${r.limit.readings} reading${r.limit.readings === 1 ? "" : "s"}: too few)` : "(no readings)";
    return [r.month, r.tokens.total ? mTok(r.tokens.total) : "-", usd(r.usd), r.usdPerMTok == null ? "-" : usd(r.usdPerMTok), r.partial ? "(so far)" : r.valueMultiple == null ? "-" : `${r.valueMultiple}x`, r.partial ? "" : r.paidPerMTok == null ? "-" : usd(r.paidPerMTok), limit];
  });
  const w = cols.map((c, i) => Math.max(c.length, ...body.map((r) => r[i].length)));
  const line = (/** @type {string[]} */ r) => r.map((c, i) => (i === 0 || i === r.length - 1 ? c.padEnd(w[i]) : c.padStart(w[i]))).join("   ").trimEnd();
  const out = [`MONTH BY MONTH (list price${m.planUSD ? `; your plan: ${usd(m.planUSD).replace(/\.00$/, "")} a month` : "; no plan price given"})`, line(cols), ...body.map(line)];
  if (m.limitChange) {
    const c = m.limitChange;
    out.push("", `A point of your 5-hour limit covered ${Math.abs(c.pct)}% ${c.pct < 0 ? "less" : "more"} list-price work in ${monthName(c.to)} than in ${monthName(c.from)} [estimated, ${c.fromReadings} and ${c.toReadings} readings]. Sparelimit cannot say why: a change to the limit, a different weighting of models or of cached tokens, and use from places these logs do not cover (chat, another machine) all look the same from here.`);
  } else if (!m.withLimit) out.push("", `Too few readings of the 5-hour limit in any month to say what a point covers. \`sparelimit calibrate --five=<percent>\` whenever the app shows a figure, or \`sparelimit calibrate --from-app\`; ${MONTHS.minReadings} readings in a month are needed.`);
  if (!m.planUSD) out.push("", "No plan price yet: `sparelimit value --plan=<dollars a month>` adds the two plan columns and remembers it.");
  out.push("", m.note);
  return out.join("\n");
}
