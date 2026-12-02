import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { COACH_DEFAULTS } from "../src/coach.mjs";
import { REPLAY } from "../src/replay.mjs";
import { SCORE, TIERS, buildScore, lineFor, scoreEvents } from "../src/score.mjs";
import { renderScoreText } from "../src/cli/score.mjs";
import { scan } from "../src/safeshare.mjs";
import { ROOT, tempSparelimitHome } from "./helpers.mjs";

tempSparelimitHome();
const NOON = (y, m, d) => new Date(y, m - 1, d, 12, 0, 0).getTime();
// ctx: context tokens; rr: cache-read dollars per million tokens; line: the session's line (120k on a 200k window)
const ev = (t, cost, ctx = 30_000, extra = {}) => ({ t, cost, side: false, ctx, rr: 1, coldUSD: 0, line: 120_000, ...extra });
const NOW = NOON(2026, 12, 2); // a Wednesday
const day = (back) => NOON(2026, 12, 2 - back);

test("a clean session scores 100", () => {
  const s = scoreEvents([ev(1, 2), ev(2, 3)]);
  assert.equal(s.score, 100);
  assert.equal(s.tier, "lean");
  assert.equal(s.label, "estimated");
  assert.equal(s.leakUSD, 0);
});

test("a cold return alone: the score falls by its share of the spend", () => {
  const s = scoreEvents([ev(1, 5), ev(2, 5, 30_000, { coldUSD: 2 })]);
  assert.equal(s.coldUSD, 2);
  assert.equal(s.overUSD, 0);
  assert.equal(s.score, 80);
  assert.equal(s.coldReturns, 1);
});

test("over the line alone: only the part past the line is a leak", () => {
  // a million tokens past the line, re-read at $1 per million: $1 of the $4
  const s = scoreEvents([ev(1, 4, 1_120_000), ev(2, 4, 30_000)]);
  assert.equal(s.overUSD, 1);
  assert.equal(s.score, 88);
  assert.equal(s.responsesOverLine, 1);
});

test("a response that is both cold and over the line never leaks more than it cost", () => {
  const s = scoreEvents([ev(1, 3, 9_000_000, { coldUSD: 10 })]);
  assert.equal(s.leakUSD, 3);
  assert.equal(s.score, 0);
  const t = scoreEvents([ev(1, 3, 9_000_000, { coldUSD: 3 })]);
  assert.equal(t.overUSD, 0, "once all of the cost is cold, nothing is counted a second time");
  assert.equal(t.leakUSD, 3);
});

test("side-thread responses never count as over the line", () => {
  const s = scoreEvents([ev(1, 5, 9_000_000, { side: true }), ev(2, 5, undefined, { side: true, rr: undefined })]);
  assert.equal(s.overUSD, 0);
  assert.equal(s.score, 100);
});

test("under the minimum spend there is no score, and nothing divides by zero", () => {
  const s = scoreEvents([ev(1, 0.5, 900_000)]);
  assert.equal(s.score, null);
  assert.equal(s.tier, null);
  assert.equal(scoreEvents([]).score, null);
});

test("tiers follow the lower bounds", () => {
  assert.deepEqual(TIERS, [[85, "lean"], [70, "tidy"], [55, "leaky"], [0, "burning"]]);
  const at = (score) => scoreEvents([ev(1, 100 - 0, 30_000, { coldUSD: 100 - score })]).tier;
  assert.equal(at(85), "lean");
  assert.equal(at(84), "tidy");
  assert.equal(at(70), "tidy");
  assert.equal(at(69), "leaky");
  assert.equal(at(55), "leaky");
  assert.equal(at(54), "burning");
});

test("the line is the coach's line and the replay's reset threshold, in percent and in tokens", () => {
  assert.equal(SCORE.linePct, COACH_DEFAULTS.resetAtPct);
  assert.equal(SCORE.linePct, REPLAY.resetThreshold * 100);
  assert.equal(SCORE.lineTokens, COACH_DEFAULTS.resetAtTokens);
  assert.equal(SCORE.lineTokens, 200_000);
});

test("the line is 120k tokens on a 200k window and 200k on a 1M window", () => {
  assert.equal(lineFor(200_000), 120_000);
  assert.equal(lineFor(1_000_000), 200_000);
  assert.equal(lineFor(300_000), 180_000);
  const at = (window, ctx) => buildScore([{ end: "x", responses: 1, contextWindowTokens: window, timeline: [{ t: NOW, cost: 10, side: false, ctx, rr: 5, coldUSD: 0 }] }], { now: NOW }).today.overUSD;
  assert.equal(at(1_000_000, 190_000), 0, "under 200k on a 1M window is under the line");
  assert.equal(at(1_000_000, 300_000), 0.5, "100k past the line at $5 per million");
  assert.equal(at(200_000, 150_000), 0.15, "30k past the line on a 200k window");
});

test("tokens under the line cost nothing, and what is past it never exceeds what is left of the response", () => {
  assert.equal(scoreEvents([ev(1, 10, 120_000), ev(2, 10, 119_999)]).overUSD, 0);
  const s = scoreEvents([ev(1, 2, 900_000_000, { coldUSD: 0.5 })]);
  assert.equal(s.overUSD, 1.5, "cost minus the cold part");
  assert.equal(s.leakUSD, 2);
});

test("a response with no cache-read price cannot be scored, and gives no NaN: its session is left out and counted", () => {
  const bad = { end: "2026-12-02T10:00:00Z", responses: 1, contextWindowTokens: 200_000, timeline: [{ t: NOW, cost: 50, side: false, ctx: 500_000, coldUSD: 0 }] };
  const good = { end: "2026-12-01T10:00:00Z", responses: 1, contextWindowTokens: 200_000, timeline: [ev(day(1), 10, 30_000)] };
  assert.equal(scoreEvents([ev(1, 10, 30_000, { rr: undefined })]).score, null);
  const s = buildScore([bad, good], { now: NOW });
  assert.equal(s.skippedSessions, 1);
  assert.equal(s.week.usd, 10, "the unscorable session is not in the totals");
  assert.match(s.note, /1 session is left out/);
  assert.doesNotMatch(JSON.stringify(s), /NaN|undefined/);
});

test("buildScore never writes into the cached results", () => {
  const r = { end: "x", responses: 1, contextWindowTokens: 1_000_000, timeline: [{ t: NOW, cost: 10, side: false, ctx: 300_000, rr: 5, coldUSD: 0 }] };
  const before = JSON.stringify(r);
  buildScore([r], { now: NOW });
  assert.equal(JSON.stringify(r), before);
});

test("a session across two days splits by response", () => {
  const r = { end: new Date(NOW).toISOString(), responses: 2, timeline: [ev(day(1), 10, 30_000), ev(NOW, 10, 30_000, { coldUSD: 5 })] };
  const s = buildScore([r], { now: NOW });
  assert.equal(s.yesterday.usd, 10);
  assert.equal(s.yesterday.score, 100);
  assert.equal(s.today.usd, 10);
  assert.equal(s.today.score, 50);
  assert.equal(s.session.usd, 20);
  assert.equal(s.session.score, 75);
  assert.equal(s.days.length, 7);
  assert.equal(s.days[6].date, "2026-12-02");
  assert.equal(s.days[0].score, null);
});

test("the week, the week before and the change", () => {
  const timeline = [
    ev(day(2), 10, 30_000, { coldUSD: 1 }), // this week: 90
    ev(day(9), 10, 30_000, { coldUSD: 3 }) // the week before: 70
  ];
  const s = buildScore([{ end: "2026-12-01T00:00:00Z", responses: 2, timeline }], { now: NOW });
  assert.equal(s.week.score, 90);
  assert.equal(s.previousWeek.score, 70);
  assert.equal(s.change, 20);
  assert.equal(s.biggestLeak, "cold");
  const none = buildScore([{ end: "2026-12-01T00:00:00Z", responses: 1, timeline: [timeline[0]] }], { now: NOW });
  assert.equal(none.change, null);
});

test("the best week needs four scored weeks, and only a finished one counts", () => {
  const weekly = (n, cold) => Array.from({ length: n }, (_, i) => ev(NOON(2026, 12, 2) - (7 * (i + 1) + 3) * 86400e3 + 0, 10, 30_000, { coldUSD: cold + i }));
  const three = buildScore([{ end: "x", responses: 3, timeline: weekly(3, 1) }], { now: NOW });
  assert.equal(three.best, null);
  const four = buildScore([{ end: "x", responses: 4, timeline: weekly(4, 1) }], { now: NOW });
  assert.ok(four.best);
  assert.equal(four.weeks.length, 8);
  assert.equal(four.weeks[7].complete, false);
  assert.ok(four.best.score >= 80);
});

test("--share prints no session, no id and nothing the scanner finds", () => {
  const timeline = [ev(day(1), 10, 30_000), ev(NOW, 10, 30_000, { coldUSD: 2 })];
  const s = buildScore([{ end: new Date(NOW).toISOString(), responses: 2, timeline }], { now: NOW });
  const text = renderScoreText(s, { share: true });
  assert.doesNotMatch(text, /This session|Today|Yesterday/);
  assert.deepEqual(scan(text, { names: ["alt", "myproject"] }), []);
});

test("--json has no NaN, undefined or Infinity, also with nothing to score", () => {
  for (const results of [[], [{ end: "x", responses: 1, timeline: [ev(NOW, 0, 990_000)] }], [{ end: "x", responses: 1, timeline: [ev(NOW, 10, 1_500_000, { coldUSD: 100 })] }]]) {
    const text = JSON.stringify(buildScore(results, { now: NOW }));
    assert.doesNotMatch(text, /NaN|undefined|Infinity/);
    assert.doesNotMatch(renderScoreText(buildScore(results, { now: NOW })), /NaN|undefined|Infinity/);
  }
});

test("the command: no logs gives the plain message and exit 1; the methodology names the score", () => {
  const home = fs.mkdtempSync(path.join(process.env.SPARELIMIT_HOME, "empty-"));
  const r = spawnSync(process.execPath, [path.join(ROOT, "sparelimit.mjs"), "score"], { encoding: "utf8", env: { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: "" } });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /found no Claude Code session logs/);
  const page = fs.readFileSync(path.join(ROOT, "site", "methodology.html"), "utf8");
  assert.match(page, /The efficiency score/);
});
