// @ts-check
/**
 * The period a card covers. By default it is the last 7 days. `--days=N` is the last N days, `--month=2026-10` is one calendar month, and
 * `--from=2026-10-01 [--to=2026-10-31]` is a range of local calendar days (`--to` defaults to today). Everything is the local calendar,
 * as in the score. The period before it, which the score is compared with, is the previous calendar month for a month and the same number
 * of days straight before for the others. Only the default 7 days carries a compare code, because a code is defined for a week.
 */
export const PERIOD = { maxDays: 366 };

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const pad = (/** @type {number} */ n) => String(n).padStart(2, "0");
const iso = (/** @type {Date} */ d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** A real calendar day "YYYY-MM-DD" as a local midnight, or null. @param {unknown} s */
export function parseDay(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s));
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = new Date(y, mo - 1, d);
  return t.getFullYear() === y && t.getMonth() === mo - 1 && t.getDate() === d && y >= 2000 ? t : null;
}

const value = (/** @type {string[]} */ args, /** @type {string} */ name) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);

/**
 * @typedef {{ kind: "default" | "days" | "month" | "range", label: string, before: string, days: number, from: number, to: number, prevFrom: number, prevTo: number, command: string, code: boolean }} Period
 * from and to are local midnights in milliseconds, to is exclusive; prevFrom and prevTo are the same for the period before.
 */

/**
 * @param {string[]} args the command's arguments
 * @param {number} [now]
 * @returns {{ period: Period } | { error: string }}
 */
export function parsePeriod(args, now = Date.now()) {
  const days = value(args, "days");
  const month = value(args, "month");
  const from = value(args, "from");
  const to = value(args, "to");
  const given = [days, month, from ?? to].filter((x) => x !== undefined).length;
  if (given > 1) return { error: "Use one of --days=N, --month=YYYY-MM, or --from=YYYY-MM-DD with --to=YYYY-MM-DD, not several." };
  const today = new Date(now);
  const t0 = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const tomorrow = new Date(t0.getFullYear(), t0.getMonth(), t0.getDate() + 1);
  const back = (/** @type {Date} */ d, /** @type {number} */ n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() - n);

  if (month !== undefined) {
    const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month);
    if (!m || Number(m[1]) < 2000) return { error: "--month must look like 2026-10 (a year, a dash, a two-digit month)." };
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const start = new Date(y, mo - 1, 1);
    if (start.getTime() > t0.getTime()) return { error: `${MONTHS[mo - 1]} ${y} has not started yet.` };
    const end = new Date(y, mo, 1);
    const prev = new Date(y, mo - 2, 1);
    const partial = end.getTime() > tomorrow.getTime();
    return { period: { kind: "month", label: `${MONTHS[mo - 1]} ${y}${partial ? " so far" : ""}`, before: "the month before", days: Math.round((Math.min(end.getTime(), tomorrow.getTime()) - start.getTime()) / 864e5), from: start.getTime(), to: end.getTime(), prevFrom: prev.getTime(), prevTo: start.getTime(), command: `--month=${y}-${pad(mo)}`, code: false } };
  }

  if (from !== undefined || to !== undefined) {
    if (from === undefined) return { error: "--to needs --from=YYYY-MM-DD as well." };
    const a = parseDay(from);
    const b = to === undefined ? t0 : parseDay(to);
    if (!a || !b) return { error: "--from and --to must be real days written like 2026-10-31." };
    if (a.getTime() > t0.getTime()) return { error: `${from} has not started yet.` };
    if (a.getTime() > b.getTime()) return { error: "--from is after --to." };
    const end = new Date(b.getFullYear(), b.getMonth(), b.getDate() + 1);
    const n = Math.round((end.getTime() - a.getTime()) / 864e5);
    if (n > PERIOD.maxDays) return { error: `A card covers at most ${PERIOD.maxDays} days; that range is ${n}.` };
    const prev = back(a, n);
    return { period: { kind: "range", label: `${iso(a)} to ${iso(b)}`, before: "the period before", days: n, from: a.getTime(), to: end.getTime(), prevFrom: prev.getTime(), prevTo: a.getTime(), command: `--from=${iso(a)}${to === undefined ? "" : ` --to=${iso(b)}`}`, code: false } };
  }

  let n = 7;
  if (days !== undefined) {
    n = Number(days);
    if (!/^\d+$/.test(days) || n < 1 || n > PERIOD.maxDays) return { error: `--days must be a whole number from 1 to ${PERIOD.maxDays}, for example --days=30.` };
  }
  const start = back(t0, n - 1);
  const prev = back(start, n);
  const isWeek = n === 7;
  return { period: { kind: days === undefined ? "default" : "days", label: `the last ${n} day${n === 1 ? "" : "s"}`, before: isWeek ? "the week before" : n === 1 ? "the day before" : `the ${n} days before`, days: n, from: start.getTime(), to: tomorrow.getTime(), prevFrom: prev.getTime(), prevTo: start.getTime(), command: `--days=${n}`, code: isWeek } };
}
