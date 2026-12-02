import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildHistory } from "../src/history.mjs";
import { MONTHS, buildMonths, renderMonthsText } from "../src/months.mjs";
import { fiveHourReadings } from "../src/readings.mjs";
import { sanitizeValue } from "../src/config.mjs";
import { scan } from "../src/safeshare.mjs";
import { ROOT, fixture, tempSparelimitHome } from "./helpers.mjs";

tempSparelimitHome();
const at = (y, m, d, h = 12) => new Date(y, m - 1, d, h).getTime();
const NOW = at(2026, 12, 10);
// [input, cache read, cache write, output]
const ev = (t, cost, tok = [1000, 8000, 500, 500]) => ({ t, cost, side: false, pct: 30, coldUSD: 0, tok });
const sess = (timeline) => ({ sessionId: "s", project: "/p", start: "x", timeline });
const results = [
  sess([ev(at(2026, 10, 3), 10), ev(at(2026, 10, 4), 20, [2000, 16000, 1000, 1000]), ev(at(2026, 11, 5), 30, [1000000, 8000000, 500000, 500000]), ev(at(2026, 12, 2), 4)]),
  sess([ev(at(2026, 11, 30, 23), 2), ev(at(2026, 12, 1, 1), 2)])
];
const row = (m, key) => m.months.find((r) => r.month === key);

test("tokens and dollars per month add up to the history's totals over the same span, and a session splits at the month boundary by response", () => {
  const m = buildMonths(results, { now: NOW, months: 4 });
  const h = buildHistory(results, { now: NOW, days: 365 });
  assert.equal(m.months.reduce((n, r) => n + r.usd, 0), h.totalUSD);
  assert.equal(m.months.length, 4);
  assert.deepEqual(m.months.map((r) => r.month), ["2026-09", "2026-10", "2026-11", "2026-12"]);
  assert.equal(row(m, "2026-11").usd, 32, "the response at 23:00 on the 30th is November's");
  assert.equal(row(m, "2026-12").usd, 6, "the one at 01:00 on the 1st is December's");
  assert.equal(row(m, "2026-10").tokens.total, 10000 + 20000);
  assert.equal(row(m, "2026-09").tokens.total, 0);
  assert.equal(row(m, "2026-09").usdPerMTok, null, "no tokens, no division");
  assert.equal(row(m, "2026-12").days, 2);
});

test("dollars per million tokens and the plan's cost per million tokens are plain arithmetic", () => {
  const m = buildMonths(results, { now: NOW, months: 3, planUSD: 200 });
  const nov = row(m, "2026-11");
  const novTokens = 10000000 + 10000;
  assert.equal(nov.tokens.total, novTokens);
  assert.equal(nov.usdPerMTok, Math.round((32 / (novTokens / 1e6)) * 100) / 100);
  assert.equal(nov.paidPerMTok, Math.round((200 / (novTokens / 1e6)) * 1000) / 1000);
  assert.equal(nov.valueMultiple, 0.16);
  assert.equal(nov.cacheReadSharePct, Math.round(((8000000 + 8000) / novTokens) * 1000) / 10);
});

test("without a plan price the plan columns are null, not zero; the month in progress never has them", () => {
  const none = buildMonths(results, { now: NOW, months: 3 });
  for (const r of none.months) assert.deepEqual([r.planUSD, r.valueMultiple, r.paidPerMTok], [null, null, null]);
  const withPlan = buildMonths(results, { now: NOW, months: 3, planUSD: 100 });
  const dec = row(withPlan, "2026-12");
  assert.equal(dec.partial, true);
  assert.deepEqual([dec.planUSD, dec.valueMultiple, dec.paidPerMTok], [null, null, null]);
  assert.equal(row(withPlan, "2026-11").valueMultiple, 0.32);
  assert.match(renderMonthsText(withPlan), /2026-12 .*\(so far\)/);
  assert.match(renderMonthsText(none), /No plan price yet: `sparelimit value --plan=/);
});

const reading = (y, m, d, pct, usd) => ({ t: at(y, m, d), pct, usd });

test("under three readings in a month there is no figure, and the reason says so", () => {
  const m = buildMonths(results, { now: NOW, months: 3, readings: [reading(2026, 11, 3, 50, 10), reading(2026, 11, 9, 40, 10)] });
  assert.equal(row(m, "2026-11").limit.fiveHourUSD, null);
  assert.equal(row(m, "2026-11").limit.readings, 2);
  assert.match(row(m, "2026-11").limit.reason, /2 readings: 3 are needed/);
  assert.equal(m.limitChange, null);
  assert.match(renderMonthsText(m), /sparelimit calibrate --five=<percent>/);
  const three = buildMonths(results, { now: NOW, months: 3, readings: [50, 40, 25].map((p, i) => reading(2026, 11, 3 + i, p, 10)) });
  assert.equal(row(three, "2026-11").limit.fiveHourUSD, 25, "the median of 20, 25 and 40");
});

test("a change in what a point covers is flagged at 20% and not at 19%", () => {
  const rs = (usdPerPoint) => [1, 2, 3].map((d, i) => ({ t: at(2026, 10, d), pct: 50, usd: usdPerPoint * 0.5 }));
  const nov = (usdPerPoint) => [1, 2, 3].map((d) => ({ t: at(2026, 11, d), pct: 50, usd: usdPerPoint * 0.5 }));
  const flagged = buildMonths(results, { now: NOW, months: 3, readings: [...rs(100), ...nov(80)] });
  assert.deepEqual(flagged.limitChange, { from: "2026-10", to: "2026-11", pct: -20, fromReadings: 3, toReadings: 3 });
  assert.match(renderMonthsText(flagged), /covered 20% less list-price work in November than in October \[estimated, 3 and 3 readings\]/);
  const quiet = buildMonths(results, { now: NOW, months: 3, readings: [...rs(100), ...nov(81)] });
  assert.equal(quiet.limitChange, null);
  const more = buildMonths(results, { now: NOW, months: 3, readings: [...rs(100), ...nov(130)] });
  assert.equal(more.limitChange.pct, 30);
});

test("readings outside the usable range are dropped", () => {
  const low = [1, 2, 3].map((d) => reading(2026, 11, d, MONTHS.minReadings, 5));
  assert.equal(row(buildMonths(results, { now: NOW, months: 2, readings: low }), "2026-11").limit.readings, 0, "too near 0 to divide by");
  const high = [1, 2, 3].map((d) => reading(2026, 11, d, 100, 5));
  assert.equal(row(buildMonths(results, { now: NOW, months: 2, readings: high }), "2026-11").limit.readings, 0, "100 is a clamp");
});

test("readings: the app's samples and your calibration points are paired with the spend in the window, in the same range, and counted once", () => {
  const t0 = at(2026, 11, 3, 12);
  const events = [{ t: t0 - 3600e3, cost: 4, tok: [1, 2, 3, 4] }, { t: t0 - 1800e3, cost: 6, tok: [10, 20, 30, 40] }, { t: t0 + 3600e3, cost: 99, tok: [9, 9, 9, 9] }];
  const later = t0 + 40 * 86400e3;
  const rows = fiveHourReadings({
    events,
    samples: [{ t: t0, fiveHourPct: 40 }, { t: t0, fiveHourPct: 100 }, { t: t0, fiveHourPct: 5 }, { t: t0, fiveHourPct: null }],
    points: [
      { at: new Date(t0).toISOString(), fivePct: 40, spendFive: 1 }, // the same moment as the sample: one reading
      { at: new Date(t0 + 30 * 60e3).toISOString(), fivePct: 60, spendFive: 0 }, // paired with the logs, not with the recorded figure
      { at: new Date(t0).toISOString(), fivePct: 97.5, spendFive: 1 }, // above the usable range
      { at: new Date(later).toISOString(), fivePct: 30, spendFive: 0 }, // no window, nothing recorded: no reading
      { at: new Date(later + 86400e3).toISOString(), fivePct: 30, spendFive: 7 } // no window: the recorded spend stands
    ]
  });
  assert.deepEqual(rows.map((r) => [r.t, r.pct, r.usd]), [[t0, 40, 10], [t0 + 30 * 60e3, 60, 10], [later + 86400e3, 30, 7]]);
  assert.deepEqual(rows[0], { t: t0, pct: 40, usd: 10, input: 11, cacheRead: 22, cacheWrite: 33, output: 44 });
});

test("the plan price in the config is a positive number or nothing", () => {
  assert.equal(sanitizeValue({ planUSD: 200 }).planUSD, 200);
  for (const bad of [undefined, null, {}, { planUSD: -1 }, { planUSD: "x" }, { planUSD: 0 }, { planUSD: 1e9 }]) assert.equal(sanitizeValue(bad).planUSD, null);
});

test("--json has no NaN or undefined, the table has no exact time, and a share-safe run passes the scanner", () => {
  const m = buildMonths([], { now: NOW, months: 24, planUSD: 20 });
  assert.doesNotMatch(JSON.stringify(m), /NaN|undefined|Infinity/);
  assert.doesNotMatch(renderMonthsText(m), /NaN|undefined|Infinity/);
  const text = renderMonthsText(buildMonths(results, { now: NOW, months: 4, planUSD: 200 }));
  assert.deepEqual(scan(text, { names: ["alt"] }), []);
});

const homeWithSession = () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "sparelimit-home-"));
  fs.mkdirSync(path.join(home, ".claude", "projects", "p"), { recursive: true });
  fs.copyFileSync(fixture("claude-code-session.jsonl"), path.join(home, ".claude", "projects", "p", "s.jsonl"));
  return home;
};

test("the command: --plan is remembered and later runs need no flag; without any plan the table still prints and says how to add one", () => {
  const sl = tempSparelimitHome();
  const home = homeWithSession();
  const run = (...args) => spawnSync(process.execPath, [path.join(ROOT, "sparelimit.mjs"), "value", ...args], { encoding: "utf8", env: { ...process.env, HOME: home, SPARELIMIT_HOME: sl, SPARELIMIT_NO_CACHE: "1" } });
  const none = run("--months=3");
  assert.equal(none.status, 0, none.stderr);
  assert.match(none.stdout, /MONTH BY MONTH \(list price; no plan price given\)/);
  assert.match(none.stdout, /No plan price yet/);
  const first = run("--plan=200", "--months=3");
  assert.equal(first.status, 0, first.stderr);
  assert.match(first.stdout, /remembered/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(sl, "config.json"), "utf8")).value.planUSD, 200);
  const later = run("--months=3");
  assert.match(later.stdout, /your plan: \$200 a month/);
  assert.doesNotMatch(later.stdout, /remembered/);
  const json = JSON.parse(run("--json", "--months=2").stdout);
  assert.equal(json.monthly.months.length, 2);
  const shared = run("--share", "--months=2");
  assert.match(shared.stderr, /Share check/);
  assert.doesNotMatch(shared.stdout, /Used at list price/, "the share view is the months only");
});

test("the replay's timeline carries each response's tokens by class, and the cached replay is rebuilt for them", async () => {
  const { parseTranscript } = await import("../src/adapters/index.mjs");
  const { replaySession } = await import("../src/replay.mjs");
  const { CACHE_VERSION } = await import("../src/replaycache.mjs");
  const session = parseTranscript(fixture("claude-code-session.jsonl"));
  const r = replaySession(session, { withEvents: true });
  assert.ok(r.timeline.length > 0);
  for (const e of r.timeline) assert.ok(Array.isArray(e.tok) && e.tok.length === 4 && e.tok.every((n) => Number.isFinite(n) && n >= 0));
  const used = session.events.reduce((n, e) => n + e.usage.input + e.usage.cacheRead + e.usage.cacheWrite5m + e.usage.cacheWrite1h + e.usage.output, 0);
  assert.equal(r.timeline.reduce((n, e) => n + e.tok.reduce((a, b) => a + b, 0), 0), used, "every token of every response is counted once");
  assert.ok(CACHE_VERSION >= 2, "an old cache entry has no token counts");
});
