import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildLedger } from "../src/ledger.mjs";
import { digestLineOnce, writeDigest } from "../src/digestcache.mjs";
import { handleHook } from "../src/hook.mjs";
import { buildScore } from "../src/score.mjs";
import { readScore, scheduleScore, scoreLineOnce, scorePath, writeScore } from "../src/scorecache.mjs";
import { configPath, writeJsonAtomic, auditPath, snapshotPath } from "../src/state.mjs";
import { ROOT, fixture, tempSparelimitHome } from "./helpers.mjs";

const at = (y, m, d, h = 12) => new Date(y, m - 1, d, h).getTime();
const NOW = at(2026, 12, 2, 15); // a Wednesday
const ev = (t, cost, coldUSD = 0) => ({ t, cost, side: false, ctx: 30_000, rr: 1, coldUSD });
const weeksBack = (n) => Array.from({ length: n }, (_, i) => ev(at(2026, 12, 2 - 7 * (i + 1) - 1), 10, 1 + i));
// this week and last week, plus `weeks` finished weeks before
const built = (timeline) => buildScore([{ end: "x", responses: timeline.length, timeline }], { now: NOW });
const yesterdayOnly = () => built([ev(at(2026, 12, 1), 10, 2), ev(at(2026, 12, 2, 9), 10, 1)]);

test("a background build starts when there is none or it is from an earlier day, never while one runs", () => {
  tempSparelimitHome();
  const calls = [];
  const spawnFn = (cmd, args) => calls.push(args[1]);
  assert.equal(scheduleScore({ now: NOW, spawnFn }), true);
  assert.deepEqual(calls, ["__refresh-score"]);
  assert.equal(scheduleScore({ now: NOW + 1000, spawnFn }), false, "already running (lock)");
  tempSparelimitHome();
  writeScore(yesterdayOnly(), NOW - 3600e3);
  assert.equal(scheduleScore({ now: NOW, spawnFn }), false, "built an hour ago, today");
  assert.equal(scheduleScore({ now: NOW + 7 * 3600e3, spawnFn }), true, "over 6 hours old");
  tempSparelimitHome();
  writeScore(yesterdayOnly(), NOW - 24 * 3600e3);
  assert.equal(scheduleScore({ now: NOW, spawnFn }), true, "built on an earlier day");
  tempSparelimitHome();
  assert.equal(scheduleScore({ now: NOW }), false, "tests and CI never start background processes");
});

test("the cache does not hold the latest session", () => {
  tempSparelimitHome();
  writeScore(yesterdayOnly(), NOW);
  assert.equal(readScore().score.session, undefined);
  assert.ok(readScore().score.week);
});

test("yesterday's line is shown once a day, with the largest leak, and not for a stale or missing cache", () => {
  tempSparelimitHome();
  assert.equal(scoreLineOnce({ now: NOW }), null, "nothing built yet");
  writeScore(yesterdayOnly(), NOW - 3600e3);
  const line = scoreLineOnce({ now: NOW });
  assert.match(line, /^Yesterday's score: 80, this week 85\. Largest leak: 2 cold returns \(\$3\); before a break of an hour or more, `sparelimit act`\.$/);
  assert.equal(scoreLineOnce({ now: NOW + 1000 }), null, "once a day");
  assert.ok(scoreLineOnce({ now: NOW + 24 * 3600e3 }) === null, "the cache is from yesterday then: wait for the build");
  tempSparelimitHome();
  writeScore(yesterdayOnly(), NOW - 3 * 86400e3);
  assert.equal(scoreLineOnce({ now: NOW }), null, "stale by more than two days");
  tempSparelimitHome();
  writeScore(built([ev(at(2026, 12, 2, 9), 10)]), NOW);
  assert.equal(scoreLineOnce({ now: NOW }), null, "yesterday has no score: say nothing");
});

test("the best week is said once, in the week after it, and is preferred over yesterday's score", () => {
  tempSparelimitHome();
  // finished weeks: the one that just ended (Nov 23-29) is the best
  const timeline = [ev(at(2026, 11, 25), 10, 0), ev(at(2026, 11, 18), 10, 2), ev(at(2026, 11, 11), 10, 3), ev(at(2026, 11, 4), 10, 4), ev(at(2026, 12, 1), 10, 1)];
  writeScore(built(timeline), NOW);
  assert.equal(readScore().score.best.weekStart, "2026-11-23");
  assert.match(scoreLineOnce({ now: NOW }), /^Best week of your last 8: 100\. `sparelimit card` makes a picture of it\.$/);
  assert.equal(scoreLineOnce({ now: NOW + 1000 }), null);
  // the next day: yesterday's line, the best week is not said twice
  writeScore(built(timeline), NOW + 24 * 3600e3);
  assert.match(scoreLineOnce({ now: NOW + 24 * 3600e3 }) || "", /^(Yesterday's score|$)/);
});

test("the digest line carries the week's score, and nothing changes without one", () => {
  tempSparelimitHome();
  const digest = { spend: { thisWeekUSD: 241, changePct: -23 } };
  writeDigest(digest, NOW - 1000);
  assert.doesNotMatch(digestLineOnce({ now: NOW }), /Score/);
  tempSparelimitHome();
  writeScore(built([ev(at(2026, 12, 1), 10, 1), ev(at(2026, 11, 25), 10, 3)]), NOW - 1000);
  writeDigest(digest, NOW - 1000);
  assert.match(digestLineOnce({ now: NOW }), /on the week before\)\. Score 90 \(\+20\)\. Run/);
});

const prompt = (id) => handleHook("userpromptsubmit", { session_id: id }, { now: NOW, refresh: false });

test("hook: the score line reaches the user once a day, can be switched off, and writes an audit row", () => {
  tempSparelimitHome();
  writeScore(yesterdayOnly(), NOW - 1000);
  const out = JSON.parse(prompt("s1").stdout);
  assert.match(out.systemMessage, /^\[sparelimit\] Yesterday's score: 80/);
  assert.equal(out.hookSpecificOutput, undefined, "not relayed to the model");
  assert.equal(prompt("s2").stdout, "", "once a day, across sessions");
  const rows = fs.readFileSync(auditPath(), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  assert.deepEqual(rows.map((r) => r.kind), ["score"]);
  tempSparelimitHome();
  writeScore(yesterdayOnly(), NOW - 1000);
  writeJsonAtomic(configPath(), { score: { enabled: false } });
  assert.equal(prompt("s3").stdout, "");
});

test("hook: a prompt that already carries the digest line gets no score line, and the score waits a day", () => {
  tempSparelimitHome();
  writeScore(yesterdayOnly(), NOW - 1000);
  writeDigest({ spend: { thisWeekUSD: 241 } }, NOW - 1000);
  const text = JSON.parse(prompt("d1").stdout).systemMessage;
  assert.match(text, /Weekly digest/);
  assert.doesNotMatch(text.replace(/Score \d+/, ""), /Yesterday's score/);
  assert.equal(prompt("d2").stdout, "");
});

test("hook: a warning is never crowded out, and the score line is not spent on that prompt", () => {
  tempSparelimitHome();
  writeScore(yesterdayOnly(), NOW - 1000);
  writeJsonAtomic(snapshotPath("w1"), { sessionId: "w1", receivedAtMs: NOW - 1000, contextPct: 65 });
  const text = JSON.parse(prompt("w1").stdout).systemMessage;
  assert.match(text, /^\[sparelimit\]/);
  assert.doesNotMatch(text, /Yesterday's score/);
  assert.match(JSON.parse(prompt("w2").stdout).systemMessage, /Yesterday's score/, "it comes on the next prompt with nothing else to say");
});

test("score rows in the audit log are not alerts: the ledger total is unchanged", () => {
  const rows = [{ t: new Date(NOW).toISOString(), kind: "score", event: "userpromptsubmit", sessionId: "s1", rule: "score.daily", message: "x" }];
  const results = [{ sessionId: "s1", project: "/p", start: new Date(NOW).toISOString(), timeline: [] }];
  const a = buildLedger({ auditRows: [], results, now: NOW, weeklyLimitUSD: 250 });
  const b = buildLedger({ auditRows: rows, results, now: NOW, weeklyLimitUSD: 250 });
  assert.deepEqual(b.totals, a.totals);
  assert.equal(b.totals.interventions, 0);
});

test("the background build writes the score and clears its lock", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "sparelimit-home-"));
  fs.mkdirSync(path.join(home, ".claude", "projects", "p"), { recursive: true });
  fs.copyFileSync(fixture("claude-code-session.jsonl"), path.join(home, ".claude", "projects", "p", "s.jsonl"));
  const sl = tempSparelimitHome();
  fs.writeFileSync(path.join(sl, "score.lock"), "{}");
  const r = spawnSync(process.execPath, [path.join(ROOT, "sparelimit.mjs"), "__refresh-score"], { encoding: "utf8", env: { ...process.env, HOME: home, SPARELIMIT_HOME: sl } });
  assert.equal(r.status, 0);
  assert.ok(fs.existsSync(scorePath()));
  assert.ok(readScore().score.week);
  assert.equal(fs.existsSync(path.join(sl, "score.lock")), false);
});

test("status line: the week's score is appended from the cache, never computed, one line, and can be switched off", async () => {
  const { handleStatusline } = await import("../src/collector.mjs");
  const raw = fs.readFileSync(fixture("statusline.json"), "utf8");
  tempSparelimitHome();
  const bare = handleStatusline(raw, { now: NOW, account: null });
  assert.doesNotMatch(bare, /score/, "no cache, no segment");
  writeScore(built([ev(at(2026, 12, 1), 10, 1)]), NOW - 1000);
  const withScore = handleStatusline(raw, { now: NOW, account: null });
  assert.equal(withScore, `${bare} · score 90`);
  assert.equal(withScore.includes("\n"), false);
  assert.doesNotMatch(handleStatusline(raw, { now: NOW + 3 * 86400e3, account: null }), /score/, "stale cache");
  writeJsonAtomic(configPath(), { score: { statusline: false } });
  assert.equal(handleStatusline(raw, { now: NOW, account: null }), bare);
});

test("the daily line names the largest of the four leaks and the one command that acts on it", () => {
  const line = (extra) => {
    tempSparelimitHome();
    const tl = [{ t: at(2026, 12, 1), cost: 10, side: false, ctx: 30_000, rr: 1, coldUSD: 0, ...extra }, { t: at(2026, 12, 2, 9), cost: 10, side: false, ctx: 30_000, rr: 1, coldUSD: 0 }];
    writeScore(buildScore([{ end: "x", responses: 2, contextWindowTokens: 200_000, spendBreakdown: { startContextTokens: extra.start || 0 }, timeline: tl }], { now: NOW }), NOW - 3600e3);
    return scoreLineOnce({ now: NOW });
  };
  assert.match(line({ coldUSD: 2 }), /Largest leak: 1 cold return \(\$2\); .*`sparelimit act`\.$/);
  assert.match(line({ ctx: 520_000, rr: 5 }), /Largest leak: 1 responses past the line .*`sparelimit act`\.$/);
  assert.match(line({ rw: 3 }), /Largest leak: rework \(\$3\); .*`sparelimit why`\.$/);
  assert.match(line({ start: 100_000, rr: 5 }), /Largest leak: the starting context \(\$\d+\); .*`sparelimit setup`\.$/);
  assert.match(line({}), /^Yesterday's score: 100, this week 100\. `sparelimit score`\.$/, "no leak: the plain line");
});

test("the version 2 notice is shown for the first 14 days after it is first seen, never in --share or --json, and keeps the other things the score remembers", async () => {
  const { scoreV2Notice, V2_NOTICE } = await import("../src/scorecache.mjs");
  tempSparelimitHome();
  assert.match(V2_NOTICE, /^This is score version 2\. It counts more than version 1, so the numbers are lower: `sparelimit method score`\.$/);
  assert.equal(scoreV2Notice({ now: NOW }), V2_NOTICE, "first seen");
  assert.equal(JSON.parse(fs.readFileSync(path.join(process.env.SPARELIMIT_HOME, "score-shown.json"), "utf8")).v2Since, "2026-12-02");
  assert.equal(scoreV2Notice({ now: NOW + 13 * 86400e3 }), V2_NOTICE, "day 13");
  assert.equal(scoreV2Notice({ now: NOW + 14 * 86400e3 }), null, "day 14: over");
  assert.equal(scoreV2Notice({ now: NOW + 60 * 86400e3 }), null);
  // the best-week line writes the same file: it must not forget the date
  tempSparelimitHome();
  scoreV2Notice({ now: NOW });
  const timeline = [ev(at(2026, 11, 25), 10, 0), ev(at(2026, 11, 18), 10, 2), ev(at(2026, 11, 11), 10, 3), ev(at(2026, 11, 4), 10, 4), ev(at(2026, 12, 1), 10, 1)];
  writeScore(built(timeline), NOW);
  assert.match(scoreLineOnce({ now: NOW }), /^Best week/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(process.env.SPARELIMIT_HOME, "score-shown.json"), "utf8")).v2Since, "2026-12-02");
  for (const flag of ["--share", "--json"]) {
    const r = spawnSync(process.execPath, [path.join(ROOT, "sparelimit.mjs"), "score", flag], { encoding: "utf8", env: { ...process.env, SPARELIMIT_HOME: fs.mkdtempSync(path.join(os.tmpdir(), "sl-notice-")), SPARELIMIT_NO_CACHE: "1" } });
    assert.doesNotMatch(r.stdout, /score version 2/, flag);
  }
});
