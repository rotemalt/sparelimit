import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { COACH_DEFAULTS } from "../src/coach.mjs";
import { REPLAY } from "../src/replay.mjs";
import { SCORE, TIERS, buildScore, excessFor, lineFor, scoreEvents, scoreEventsV1, SCORE_VERSION } from "../src/score.mjs";
import { besideFrom, besideLines, leakTable, renderScoreText } from "../src/cli/score.mjs";
import { scan } from "../src/safeshare.mjs";
import { ROOT, tempSparelimitHome } from "./helpers.mjs";

tempSparelimitHome();
const NOON = (y, m, d) => new Date(y, m - 1, d, 12, 0, 0).getTime();
// ctx: context tokens; rr: cache-read dollars per million tokens; line: the session's line (120k on a 200k window)
const ev = (t, cost, ctx = 30_000, extra = {}) => ({ t, cost, side: false, ctx, rr: 1, coldUSD: 0, line: 120_000, ln: 120_000, ...extra });
const NOW = NOON(2026, 12, 2); // a Wednesday
const day = (back) => NOON(2026, 12, 2 - back);

test("version 1 (SL1- codes): a clean session scores 100", () => {
  const s = scoreEventsV1([ev(1, 2), ev(2, 3)]);
  assert.equal(s.score, 100);
  assert.equal(s.tier, "lean");
  assert.equal(s.label, "estimated");
  assert.equal(s.leakUSD, 0);
});

test("a cold return alone: the score falls by its share of the spend", () => {
  const s = scoreEventsV1([ev(1, 5), ev(2, 5, 30_000, { coldUSD: 2 })]);
  assert.equal(s.coldUSD, 2);
  assert.equal(s.overUSD, 0);
  assert.equal(s.score, 80);
  assert.equal(s.coldReturns, 1);
});

test("over the line alone: only the part past the line is a leak", () => {
  // a million tokens past the line, re-read at $1 per million: $1 of the $4
  const s = scoreEventsV1([ev(1, 4, 1_120_000), ev(2, 4, 30_000)]);
  assert.equal(s.overUSD, 1);
  assert.equal(s.score, 88);
  assert.equal(s.responsesOverLine, 1);
});

test("a response that is both cold and over the line never leaks more than it cost", () => {
  const s = scoreEventsV1([ev(1, 3, 9_000_000, { coldUSD: 10 })]);
  assert.equal(s.leakUSD, 3);
  assert.equal(s.score, 0);
  const t = scoreEventsV1([ev(1, 3, 9_000_000, { coldUSD: 3 })]);
  assert.equal(t.overUSD, 0, "once all of the cost is cold, nothing is counted a second time");
  assert.equal(t.leakUSD, 3);
});

test("side-thread responses never count as over the line", () => {
  const s = scoreEventsV1([ev(1, 5, 9_000_000, { side: true }), ev(2, 5, undefined, { side: true, rr: undefined })]);
  assert.equal(s.overUSD, 0);
  assert.equal(s.score, 100);
});

test("under the minimum spend there is no score, and nothing divides by zero", () => {
  const s = scoreEventsV1([ev(1, 0.5, 900_000)]);
  assert.equal(s.score, null);
  assert.equal(s.tier, null);
  assert.equal(scoreEventsV1([]).score, null);
});

test("tiers follow the lower bounds", () => {
  assert.deepEqual(TIERS, [[85, "lean"], [70, "tidy"], [55, "leaky"], [0, "burning"]]);
  const at = (score) => scoreEventsV1([ev(1, 100 - 0, 30_000, { coldUSD: 100 - score })]).tier;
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
  assert.equal(scoreEventsV1([ev(1, 10, 120_000), ev(2, 10, 119_999)]).overUSD, 0);
  const s = scoreEventsV1([ev(1, 2, 900_000_000, { coldUSD: 0.5 })]);
  assert.equal(s.overUSD, 1.5, "cost minus the cold part");
  assert.equal(s.leakUSD, 2);
});

test("a response with no cache-read price cannot be scored, and gives no NaN: its session is left out and counted", () => {
  const bad = { end: "2026-12-02T10:00:00Z", responses: 1, contextWindowTokens: 200_000, timeline: [{ t: NOW, cost: 50, side: false, ctx: 500_000, coldUSD: 0 }] };
  const good = { end: "2026-12-01T10:00:00Z", responses: 1, contextWindowTokens: 200_000, timeline: [ev(day(1), 10, 30_000)] };
  assert.equal(scoreEventsV1([ev(1, 10, 30_000, { rr: undefined })]).score, null);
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
  assert.equal(s.session.score, null, "two responses are too few for a session score of its own");
  assert.equal(s.week.score, 75, "but they count in the week");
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

// ---- score version 2: cold, rework, setup and over, each taken from what is left of a response, in that order
const e2 = (t, cost, ctx = 30_000, extra = {}) => ({ t, cost, side: false, ctx, rr: 1, coldUSD: 0, rw: 0, ln: 120_000, sx: 0, ...extra });

test("version 2 is the current version, and version 1 results are unchanged", () => {
  assert.equal(SCORE_VERSION, 2);
  assert.equal(SCORE.bareStartTokens, 40_000);
  assert.equal(SCORE.minSessionResponses, 20);
  const s = scoreEventsV1([ev(1, 5), ev(2, 5, 30_000, { coldUSD: 2 })]);
  assert.deepEqual([s.score, s.coldUSD, s.overUSD], [80, 2, 0]);
  assert.equal("reworkUSD" in s, false, "version 1 has no rework or setup part");
});

test("each part on its own", () => {
  assert.equal(scoreEvents([e2(1, 5), e2(2, 5, 30_000, { coldUSD: 2 })]).score, 80);
  const rw = scoreEvents([e2(1, 5), e2(2, 5, 30_000, { rw: 1 })]);
  assert.deepEqual([rw.reworkUSD, rw.score], [1, 90]);
  const setup = scoreEvents([e2(1, 10, 80_000, { sx: 60_000, rr: 5 })]);
  assert.deepEqual([setup.setupUSD, setup.overUSD, setup.score], [0.3, 0, 97], "60k tokens re-sent at $5 per million");
  const over = scoreEvents([e2(1, 4, 1_120_000), e2(2, 4, 30_000)]);
  assert.deepEqual([over.overUSD, over.score, over.responsesOverLine], [1, 88, 1]);
});

test("the order of take: a response whose parts exceed its cost leaks exactly its cost, and the earlier part wins", () => {
  const s = scoreEvents([e2(1, 3, 9_000_000, { coldUSD: 1, rw: 1, sx: 100_000 })]);
  assert.equal(s.leakUSD, 3);
  assert.equal(s.score, 0);
  assert.deepEqual([s.coldUSD, s.reworkUSD, s.setupUSD, s.overUSD], [1, 1, 0.1, 0.9], "cold, then rework, then setup, then over takes the rest");
  const all = scoreEvents([e2(1, 3, 9_000_000, { coldUSD: 10, rw: 10, sx: 100_000 })]);
  assert.deepEqual([all.coldUSD, all.reworkUSD, all.setupUSD, all.overUSD], [3, 0, 0, 0]);
});

test("the excess is taken out of the context before the line is applied", () => {
  // 150k of context with 50k of it the starting excess: 100k of conversation, under the 120k line
  const s = scoreEvents([e2(1, 10, 150_000, { sx: 50_000 })]);
  assert.equal(s.overUSD, 0);
  assert.equal(s.setupUSD, 0.05);
  // 190k with the same excess: 140k of conversation, 20k past the line
  assert.equal(scoreEvents([e2(1, 10, 190_000, { sx: 50_000 })]).overUSD, 0.02);
});

test("setup is zero for side threads and for a session that starts under a bare start", () => {
  const side = scoreEvents([e2(1, 10, 80_000, { side: true, sx: 60_000, rr: 5 })]);
  assert.equal(side.setupUSD, 0);
  assert.equal(scoreEvents([e2(1, 10, 190_000, { side: true, sx: 60_000 })]).overUSD, 0.07, "a side thread is judged by the same line, with no excess taken out");
  assert.equal(excessFor(40_000), 0);
  assert.equal(excessFor(39_000), 0);
  assert.equal(excessFor(102_000), 62_000);
  const r = { end: "x", responses: 1, contextWindowTokens: 200_000, spendBreakdown: { startContextTokens: 30_000 }, timeline: [{ t: NOW, cost: 10, side: false, ctx: 60_000, rr: 5, coldUSD: 0 }] };
  assert.equal(buildScore([r], { now: NOW }).today.setupUSD, 0);
  const heavy = { ...r, spendBreakdown: { startContextTokens: 100_000 } };
  assert.equal(buildScore([heavy], { now: NOW }).today.setupUSD, 0.3, "60k above a bare start, re-sent at $5 per million");
});

test("the line: 120k on a 200k window and 200k on a 1M window, and tokens below it cost nothing", () => {
  const at = (window, ctx) => buildScore([{ end: "x", responses: 1, contextWindowTokens: window, timeline: [{ t: NOW, cost: 10, side: false, ctx, rr: 5, coldUSD: 0 }] }], { now: NOW }).today.overUSD;
  assert.equal(at(200_000, 120_000), 0);
  assert.equal(at(200_000, 150_000), 0.15);
  assert.equal(at(1_000_000, 200_000), 0);
  assert.equal(at(1_000_000, 300_000), 0.5);
});

test("a session of 19 main responses has no score of its own but counts in its day; 20 has one", () => {
  const many = (n) => Array.from({ length: n }, (_, i) => e2(NOW - i, 1, 30_000, { coldUSD: i === 0 ? 0.5 : 0 }));
  const r = (n) => ({ end: new Date(NOW).toISOString(), responses: n, contextWindowTokens: 200_000, timeline: many(n) });
  const short = buildScore([r(19)], { now: NOW });
  assert.equal(short.session.score, null);
  assert.match(short.session.reason, /Under 20 responses/);
  assert.equal(short.today.usd, 19);
  assert.equal(short.today.score, 97, "in its day");
  const long = buildScore([r(20)], { now: NOW });
  assert.equal(long.session.score, 98);
  assert.equal(long.session.reason, null);
  const sides = [...many(19), ...Array.from({ length: 5 }, (_, i) => e2(NOW - 100 - i, 1, 30_000, { side: true }))];
  assert.equal(scoreEvents(sides, { contextWindowTokens: 200_000 }).score, null, "side responses do not count toward the 20");
});

test("an event without a cache-read price cannot be scored by version 2 and gives no NaN", () => {
  const bad = scoreEvents([e2(1, 10), e2(2, 10, 30_000, { rr: undefined })]);
  assert.equal(bad.score, null);
  assert.match(bad.reason, /cannot be scored/);
  assert.equal(scoreEvents([e2(1, 10, 30_000, { side: true, rr: undefined })]).score, null, "side threads need it too");
  assert.doesNotMatch(JSON.stringify(bad), /NaN|undefined|Infinity/);
  const old = { end: "x", responses: 1, contextWindowTokens: 200_000, timeline: [{ t: NOW, cost: 10, side: false, ctx: 30_000, coldUSD: 0 }] };
  const s = buildScore([old], { now: NOW });
  assert.equal(s.skippedSessions, 1);
  assert.doesNotMatch(JSON.stringify(s), /NaN|undefined|Infinity/);
  // a missing rework share is no rework
  assert.equal(scoreEvents([e2(1, 10, 30_000, { rw: undefined })]).score, 100);
});

test("the biggest leak is one of cold, rework, setup, over or null", () => {
  const week = (extra) => buildScore([{ end: "x", responses: 1, contextWindowTokens: 200_000, timeline: [{ t: day(1), cost: 10, side: false, ctx: 30_000, rr: 1, coldUSD: 0, ...extra }], spendBreakdown: { startContextTokens: extra.start || 0 } }], { now: NOW }).biggestLeak;
  assert.equal(week({}), null);
  assert.equal(week({ coldUSD: 1 }), "cold");
  assert.equal(week({ rw: 1 }), "rework");
  assert.equal(week({ start: 80_000, rr: 5 }), "setup");
  assert.equal(week({ ctx: 520_000, rr: 5 }), "over");
});

test("the leak table lists the four leaks, largest first, with dollars, share of the week and the command that acts", () => {
  const s = buildScore([{ end: "x", responses: 4, contextWindowTokens: 200_000, spendBreakdown: { startContextTokens: 100_000 }, timeline: [
    { t: day(1), cost: 100, side: false, ctx: 300_000, rr: 5, coldUSD: 10, rw: 4 }
  ] }], { now: NOW });
  const lines = leakTable(s.week);
  assert.match(lines[1], /^Where this week's score went\s+\[estimated\]$/);
  const names = lines.slice(2).map((l) => l.trim().split(/\s{2,}/)[0]);
  assert.equal(names.length, 4);
  const usds = lines.slice(2).map((l) => Number(/\$([\d,.]+)/.exec(l)[1].replace(",", "")));
  assert.deepEqual(usds, [...usds].sort((a, b) => b - a), "largest first");
  assert.match(lines.join("\n"), /`sparelimit act`/);
  assert.match(lines.join("\n"), /`sparelimit setup`/);
  assert.match(lines.join("\n"), /`sparelimit why`/);
  assert.match(lines.join("\n"), /\d+%/);
  assert.deepEqual(leakTable({ usd: 0, coldUSD: 0, overUSD: 0, setupUSD: 0, reworkUSD: 0 }), []);
});

test("beside the score: the model line carries its caution and its label, the subagent line its own label, and neither is in the score", () => {
  const lines = besideLines(besideFrom({ models: { tierSavingUSD: { low: 1859.85 } }, delegation: { lightAgents: 79, lightAgentsUSD: 9.31 } }));
  const text = lines.join("\n");
  assert.match(text, /not counted in it/);
  assert.match(text, /\$1,860 less \[estimated\]/);
  assert.match(text, /Quality is not measured/);
  assert.match(text, /79 subagents made three calls or fewer \(\$9\.31 in all\) \[derived\]/);
  assert.match(text, /sparelimit models/);
  assert.match(text, /sparelimit delegate/);
  assert.deepEqual(besideLines(besideFrom({})), [], "nothing to say: no heading either");
  const s = buildScore([{ end: "x", responses: 1, timeline: [ev(day(1), 10, 30_000)] }], { now: NOW });
  const out = renderScoreText(s, { besideScore: besideFrom({ models: { tierSavingUSD: { low: 5 } } }) });
  assert.match(out, /Where this week's score went/);
  assert.match(out, /Beside the score/);
  assert.doesNotMatch(renderScoreText(s, { share: true }), /Beside the score/, "nothing about models in a shared score");
});
