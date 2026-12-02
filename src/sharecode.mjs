// @ts-check
/**
 * The share code on a card: plain and readable on purpose, so anyone can see it carries nothing else. Two shapes, one per score version:
 *
 *   SL2-<score 0..100>-<cold %>-<past the line %>-<starting context %>-<rework %>-<ISO year>W<ISO week>      for example  SL2-62-12-19-7-1-2026W49
 *   SL1-<score 0..100>-<cold %>-<past the line %>-<ISO year>W<ISO week>                                       for example  SL1-88-5-3-2026W49
 *
 * Each percent is that leak's share of the week's spend, whole numbers. No dollars, no dates finer than a week, no names. `SL2` is the version
 * of the score (SCORE_VERSION); `SL1` codes were made with the earlier score and are only compared with it. A code is typed input from a
 * stranger: `decodeShare` accepts only these exact shapes and returns numbers, never the text it was given.
 */
const SHAPE_V2 = /^SL2-(\d{1,3})-(\d{1,3})-(\d{1,3})-(\d{1,3})-(\d{1,3})-(\d{4})W(\d{2})$/;
const SHAPE_V1 = /^SL1-(\d{1,3})-(\d{1,3})-(\d{1,3})-(\d{4})W(\d{2})$/;

/** The ISO 8601 year and week of a date, in local time, as "2026W49". @param {Date | number | string} date */
export function isoWeek(date) {
  const d = new Date(date);
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7)); // the Thursday of this week decides the year
  const week = Math.ceil(((t.getTime() - Date.UTC(t.getUTCFullYear(), 0, 1)) / 86400e3 + 1) / 7);
  return `${t.getUTCFullYear()}W${String(week).padStart(2, "0")}`;
}

const share = (/** @type {number} */ x, /** @type {number} */ usd) => Math.max(0, Math.min(100, Math.round((100 * x) / usd)));
const weekOk = (/** @type {number} */ year, /** @type {number} */ week) => year >= 2024 && year <= 2100 && week >= 1 && week <= 53;
const weekText = (/** @type {number} */ year, /** @type {number} */ week) => `${year}W${String(week).padStart(2, "0")}`;

/**
 * The version 2 code.
 * @param {{ score: number | null, usd: number, coldUSD: number, overUSD: number, setupUSD: number, reworkUSD: number }} week the `week` object of buildScore
 * @param {Date | number | string} [date] which ISO week the code is for
 * @returns {string | null} null when the period has no score
 */
export function encodeShare(week, date = new Date()) {
  if (week.score == null || !(week.usd > 0)) return null;
  const p = (/** @type {number} */ x) => share(x, week.usd);
  return `SL2-${Math.max(0, Math.min(100, week.score))}-${p(week.coldUSD)}-${p(week.overUSD)}-${p(week.setupUSD)}-${p(week.reworkUSD)}-${isoWeek(date)}`;
}

/**
 * The version 1 code, which the cards no longer carry. Kept so the shape can still be made for tests and for anyone comparing old codes.
 * @param {{ score: number | null, usd: number, coldUSD: number, overUSD: number }} week
 * @param {Date | number | string} [date]
 * @returns {string | null}
 */
export function encodeShareV1(week, date = new Date()) {
  if (week.score == null || !(week.usd > 0)) return null;
  return `SL1-${Math.max(0, Math.min(100, week.score))}-${share(week.coldUSD, week.usd)}-${share(week.overUSD, week.usd)}-${isoWeek(date)}`;
}

/**
 * @param {unknown} text
 * @returns {{ version: 1, score: number, coldPct: number, overPct: number, week: string } | { version: 2, score: number, coldPct: number, overPct: number, setupPct: number, reworkPct: number, week: string } | null} null for anything that is not exactly a code
 */
export function decodeShare(text) {
  if (typeof text !== "string" || text.length > 40) return null;
  const t = text.trim();
  const m2 = SHAPE_V2.exec(t);
  if (m2) {
    const [score, coldPct, overPct, setupPct, reworkPct, year, week] = m2.slice(1, 8).map(Number);
    if (score > 100 || [coldPct, overPct, setupPct, reworkPct].some((x) => x > 100) || coldPct + overPct + setupPct + reworkPct > 102) return null; // four rounded shares can add to 102
    if (!weekOk(year, week)) return null;
    return { version: 2, score, coldPct, overPct, setupPct, reworkPct, week: weekText(year, week) };
  }
  const m = SHAPE_V1.exec(t);
  if (!m) return null;
  const [score, coldPct, overPct, year, week] = m.slice(1, 6).map(Number);
  if (score > 100 || coldPct > 100 || overPct > 100 || coldPct + overPct > 101) return null;
  if (!weekOk(year, week)) return null;
  return { version: 1, score, coldPct, overPct, week: weekText(year, week) };
}
