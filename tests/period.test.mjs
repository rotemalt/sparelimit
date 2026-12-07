import test from "node:test";
import assert from "node:assert/strict";
import { buildCard, renderCardSvg } from "../src/card.mjs";
import { parsePeriod, parseDay } from "../src/period.mjs";
import { buildScore } from "../src/score.mjs";
import { scan } from "../src/safeshare.mjs";

const NOON = (y, m, d) => new Date(y, m - 1, d, 12, 0, 0).getTime();
const NOW = NOON(2026, 12, 4);
const ok = (args) => {
  const r = parsePeriod(args, NOW);
  assert.ok("period" in r, JSON.stringify(r));
  return r.period;
};
const bad = (args) => {
  const r = parsePeriod(args, NOW);
  assert.ok("error" in r, "expected an error for " + args.join(" "));
  return r.error;
};

test("no option is the last 7 days with a compare code; --days=7 is the same window", () => {
  const p = ok([]);
  assert.deepEqual([p.kind, p.days, p.code, p.before], ["default", 7, true, "the week before"]);
  assert.equal(p.to, new Date(2026, 11, 5).getTime());
  assert.equal(p.from, new Date(2026, 11, 5 - 7).getTime());
  assert.equal(ok(["--days=7"]).code, true);
});

test("--days=N is the last N days and the N days before them, with no code", () => {
  const p = ok(["--days=30"]);
  assert.deepEqual([p.kind, p.days, p.code, p.label, p.before, p.command], ["days", 30, false, "the last 30 days", "the 30 days before", "--days=30"]);
  assert.equal(p.prevTo, p.from);
  assert.equal(p.prevFrom, new Date(2026, 11, 5 - 60).getTime());
  assert.match(bad(["--days=0"]), /whole number from 1 to 366/);
  assert.match(bad(["--days=1.5"]), /whole number/);
  assert.match(bad(["--days=abc"]), /whole number/);
  assert.match(bad(["--days=400"]), /whole number/);
});

test("--month is one calendar month compared with the month before; the month in progress is labelled so far", () => {
  const p = ok(["--month=2026-10"]);
  assert.deepEqual([p.kind, p.days, p.label, p.before, p.code], ["month", 31, "October 2026", "the month before", false]);
  assert.equal(p.from, new Date(2026, 9, 1).getTime());
  assert.equal(p.to, new Date(2026, 10, 1).getTime());
  assert.equal(p.prevFrom, new Date(2026, 8, 1).getTime());
  assert.equal(p.prevTo, p.from);
  assert.equal(ok(["--month=2026-12"]).label, "December 2026 so far");
  assert.match(bad(["--month=2026-13"]), /look like 2026-10/);
  assert.match(bad(["--month=10"]), /look like 2026-10/);
  assert.match(bad(["--month=2027-01"]), /has not started/);
});

test("--from and --to are local calendar days, --to defaults to today, and bad ranges say why", () => {
  const p = ok(["--from=2026-10-01", "--to=2026-10-31"]);
  assert.deepEqual([p.kind, p.days, p.label, p.command], ["range", 31, "2026-10-01 to 2026-10-31", "--from=2026-10-01 --to=2026-10-31"]);
  assert.equal(p.prevFrom, new Date(2026, 7, 31).getTime()); // the 31 days straight before 1 October
  assert.equal(ok(["--from=2026-12-01"]).days, 4);
  assert.match(bad(["--to=2026-10-31"]), /needs --from/);
  assert.match(bad(["--from=2026-10-31", "--to=2026-10-01"]), /after --to/);
  assert.match(bad(["--from=2026-02-30"]), /real days/);
  assert.match(bad(["--from=2020-01-01"]), /at most 366/);
  assert.match(bad(["--from=2027-01-01"]), /has not started/);
});

test("the options cannot be mixed", () => {
  assert.match(bad(["--days=3", "--month=2026-10"]), /not several/);
  assert.match(bad(["--month=2026-10", "--from=2026-10-01"]), /not several/);
  assert.equal(parseDay("2026-02-29"), null);
  assert.ok(parseDay("2028-02-29"));
});

// a response in a small context is clean; one far past the line leaks
const ev = (t, cost, ctx = 30_000) => ({ t, cost, side: false, ctx, rr: 1, coldUSD: 0, line: 120_000, ln: 120_000 });
const results = [{ end: "x", responses: 40, contextWindowTokens: 200_000, timeline: [ev(NOON(2026, 10, 5), 10), ev(NOON(2026, 10, 20), 10, 1_120_000), ev(NOON(2026, 9, 10), 10), ev(NOON(2026, 12, 3), 10)] }];

test("buildScore with a period scores that period, compares with the period before, and counts its sessions; with none it is unchanged", () => {
  const p = ok(["--month=2026-10"]);
  const s = buildScore(results, { now: NOW, period: p });
  assert.equal(s.week.usd, 20);
  assert.ok(s.week.score < 100);
  assert.equal(s.previousWeek.usd, 10);
  assert.equal(s.previousWeek.score, 100);
  assert.equal(s.change, s.week.score - 100);
  assert.equal(s.windowSessions, 1);
  const none = buildScore(results, { now: NOW });
  assert.equal(none.week.usd, 10); // only the 3 December response is in the last 7 days
  assert.equal(none.windowSessions, 1);
  assert.equal(buildScore([{ ...results[0], timeline: [ev(NOON(2026, 9, 10), 10)] }], { now: NOW, period: p }).windowSessions, 0);
});

const habits = { sessions: 12, weeks: 3.5, totalUSD: 1234.56, savings: [], atStake: [] };
const spend = { cacheReadUSD: 600, cacheWriteUSD: 300, outputUSD: 100, inputUSD: 0, startContextUSD: 90 };
const week = { score: 54, usd: 200, coldUSD: 20, overUSD: 60, setupUSD: 18, reworkUSD: 2 };

test("a card for a month names it, compares with the month before, has no code, and says how to make one", () => {
  const p = ok(["--month=2026-10"]);
  const c = buildCard({ habits, spend, hideDollars: true, date: "2026-12-04T10:00:00Z", score: { week, change: -9, period: p, sessions: 38 } });
  assert.equal(c.score.code, null);
  assert.deepEqual(c.score.parts, { coldPct: 10, overPct: 30, setupPct: 9, reworkPct: 1 });
  const svg = renderCardSvg(c);
  assert.match(svg, /October 2026, read on 2026-12-04/);
  assert.match(svg, /9 points below the month before/);
  assert.match(svg, /From 38 sessions in October 2026\./);
  assert.match(svg, /sparelimit card --month=2026-10/);
  assert.doesNotMatch(svg, /--vs=/);
  assert.doesNotMatch(svg, /last 7 days/);
  assert.match(svg, /30% past the line/);
  assert.deepEqual(scan(svg, { names: ["dana"] }), []);
  // with dollars on, the amount is the period's own spend, not everything in the logs
  assert.match(renderCardSvg(buildCard({ habits, spend, date: "2026-12-04T10:00:00Z", score: { week, change: -9, period: p, sessions: 1 } })), /From \$200 of usage at list price, 1 session in October 2026\./);
});

test("a card for the last 7 days is unchanged by the period work: its code, its words and its parts", () => {
  const c = buildCard({ habits, spend, date: "2026-12-04T10:00:00Z", score: { week, change: 6, period: ok([]), sessions: 5 } });
  assert.match(c.score.code, /^SL2-54-10-30-9-1-2026W49$/);
  assert.equal(c.score.period, null);
  const svg = renderCardSvg(c);
  assert.match(svg, /the last 7 days, read on 2026-12-04/);
  assert.match(svg, /6 points above the week before/);
  assert.match(svg, /sparelimit score --vs=/);
});

test("a card for 30 days says so, and a period with too little work has no score and the plain card", () => {
  const c = buildCard({ habits, spend, date: "2026-12-04T10:00:00Z", score: { week, change: null, period: ok(["--days=30"]), sessions: 20 } });
  const svg = renderCardSvg(c);
  assert.match(svg, /the last 30 days, read on/);
  assert.match(svg, /sparelimit card --days=30/);
  assert.doesNotMatch(svg, /week before|month before|days before/);
  const empty = buildCard({ habits, spend, date: "2026-12-04T10:00:00Z", score: { week: { score: null, usd: 0, coldUSD: 0, overUSD: 0 }, change: null, period: ok(["--days=30"]), sessions: 0 } });
  assert.equal(empty.score, null);
});
