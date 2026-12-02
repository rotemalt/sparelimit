import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { COACH_DEFAULTS } from "../src/coach.mjs";
import { REPLAY } from "../src/replay.mjs";
import { SCORE, TIERS, buildScore, scoreEvents } from "../src/score.mjs";
import { renderScoreText } from "../src/cli/score.mjs";
import { scan } from "../src/safeshare.mjs";
import { ROOT, tempSparelimitHome } from "./helpers.mjs";

tempSparelimitHome();
const NOON = (y, m, d) => new Date(y, m - 1, d, 12, 0, 0).getTime();
const ev = (t, cost, pct = 30, extra = {}) => ({ t, cost, side: false, pct, coldUSD: 0, ...extra });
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
  const s = scoreEvents([ev(1, 5), ev(2, 5, 30, { coldUSD: 2 })]);
  assert.equal(s.coldUSD, 2);
  assert.equal(s.overUSD, 0);
  assert.equal(s.score, 80);
  assert.equal(s.coldReturns, 1);
});

test("over the line alone: only the part past the line is a leak", () => {
  // 80% of the window: 1 - 60/80 = a quarter of the cost
  const s = scoreEvents([ev(1, 4, 80), ev(2, 4, 30)]);
  assert.equal(s.overUSD, 1);
  assert.equal(s.score, 88);
  assert.equal(s.responsesOverLine, 1);
});

test("a response that is both cold and over the line never leaks more than it cost", () => {
  const s = scoreEvents([ev(1, 3, 95, { coldUSD: 10 })]);
  assert.equal(s.leakUSD, 3);
  assert.equal(s.score, 0);
  const t = scoreEvents([ev(1, 3, 95, { coldUSD: 3 })]);
  assert.equal(t.overUSD, 0, "once all of the cost is cold, nothing is counted a second time");
  assert.equal(t.leakUSD, 3);
});

test("side-thread responses never count as over the line", () => {
  const s = scoreEvents([ev(1, 5, 90, { side: true }), ev(2, 5, null, { side: true })]);
  assert.equal(s.overUSD, 0);
  assert.equal(s.score, 100);
});

test("under the minimum spend there is no score, and nothing divides by zero", () => {
  const s = scoreEvents([ev(1, 0.5, 90)]);
  assert.equal(s.score, null);
  assert.equal(s.tier, null);
  assert.equal(scoreEvents([]).score, null);
});

test("tiers follow the lower bounds", () => {
  assert.deepEqual(TIERS.map((t) => t[1]), ["lean", "tidy", "leaky", "burning"]);
  const at = (score) => scoreEvents([ev(1, 100 - 0, 30, { coldUSD: 100 - score })]).tier;
  assert.equal(at(90), "lean");
  assert.equal(at(89), "tidy");
  assert.equal(at(80), "tidy");
  assert.equal(at(79), "leaky");
  assert.equal(at(70), "leaky");
  assert.equal(at(69), "burning");
});

test("the line is the coach's line and the replay's reset threshold", () => {
  assert.equal(SCORE.linePct, COACH_DEFAULTS.resetAtPct);
  assert.equal(SCORE.linePct, REPLAY.resetThreshold * 100);
});

test("a session across two days splits by response", () => {
  const r = { end: new Date(NOW).toISOString(), responses: 2, timeline: [ev(day(1), 10, 30), ev(NOW, 10, 30, { coldUSD: 5 })] };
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
    ev(day(2), 10, 30, { coldUSD: 1 }), // this week: 90
    ev(day(9), 10, 30, { coldUSD: 3 }) // the week before: 70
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
  const weekly = (n, cold) => Array.from({ length: n }, (_, i) => ev(NOON(2026, 12, 2) - (7 * (i + 1) + 3) * 86400e3 + 0, 10, 30, { coldUSD: cold + i }));
  const three = buildScore([{ end: "x", responses: 3, timeline: weekly(3, 1) }], { now: NOW });
  assert.equal(three.best, null);
  const four = buildScore([{ end: "x", responses: 4, timeline: weekly(4, 1) }], { now: NOW });
  assert.ok(four.best);
  assert.equal(four.weeks.length, 8);
  assert.equal(four.weeks[7].complete, false);
  assert.ok(four.best.score >= 80);
});

test("--share prints no session, no id and nothing the scanner finds", () => {
  const timeline = [ev(day(1), 10, 30), ev(NOW, 10, 30, { coldUSD: 2 })];
  const s = buildScore([{ end: new Date(NOW).toISOString(), responses: 2, timeline }], { now: NOW });
  const text = renderScoreText(s, { share: true });
  assert.doesNotMatch(text, /This session|Today|Yesterday/);
  assert.deepEqual(scan(text, { names: ["alt", "myproject"] }), []);
});

test("--json has no NaN, undefined or Infinity, also with nothing to score", () => {
  for (const results of [[], [{ end: "x", responses: 1, timeline: [ev(NOW, 0, 99)] }], [{ end: "x", responses: 1, timeline: [ev(NOW, 10, 150, { coldUSD: 100 })] }]]) {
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
