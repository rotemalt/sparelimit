// @ts-check
/**
 * The share code on a card: plain and readable on purpose, so anyone can see it carries nothing else.
 *
 *   SL1-<score 0..100>-<cold share of spend, whole %>-<over-the-line share of spend, whole %>-<ISO year>W<ISO week>
 *   for example  SL1-88-5-3-2026W49
 *
 * No dollars, no dates finer than a week, no names. `SL1` is the version of the score (SCORE_VERSION). A code is typed input from a stranger:
 * `decodeShare` accepts only this exact shape and returns numbers, never the text it was given.
 */
const SHAPE = /^SL1-(\d{1,3})-(\d{1,3})-(\d{1,3})-(\d{4})W(\d{2})$/;

/** The ISO 8601 year and week of a date, in local time, as "2026W49". @param {Date | number | string} date */
export function isoWeek(date) {
  const d = new Date(date);
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7)); // the Thursday of this week decides the year
  const week = Math.ceil(((t.getTime() - Date.UTC(t.getUTCFullYear(), 0, 1)) / 86400e3 + 1) / 7);
  return `${t.getUTCFullYear()}W${String(week).padStart(2, "0")}`;
}

/**
 * @param {{ score: number | null, usd: number, coldUSD: number, overUSD: number }} week the `week` object of buildScore
 * @param {Date | number | string} [date] which ISO week the code is for
 * @returns {string | null} null when the period has no score
 */
export function encodeShare(week, date = new Date()) {
  if (week.score == null || !(week.usd > 0)) return null;
  const pct = (/** @type {number} */ x) => Math.max(0, Math.min(100, Math.round((100 * x) / week.usd)));
  return `SL1-${Math.max(0, Math.min(100, week.score))}-${pct(week.coldUSD)}-${pct(week.overUSD)}-${isoWeek(date)}`;
}

/**
 * @param {unknown} text
 * @returns {{ score: number, coldPct: number, overPct: number, week: string } | null} null for anything that is not exactly a code
 */
export function decodeShare(text) {
  if (typeof text !== "string" || text.length > 40) return null;
  const m = SHAPE.exec(text.trim());
  if (!m) return null;
  const [score, coldPct, overPct, year, week] = [m[1], m[2], m[3], m[4], m[5]].map(Number);
  if (score > 100 || coldPct > 100 || overPct > 100 || coldPct + overPct > 101) return null;
  if (year < 2024 || year > 2100 || week < 1 || week > 53) return null;
  return { score, coldPct, overPct, week: `${year}W${String(week).padStart(2, "0")}` };
}
