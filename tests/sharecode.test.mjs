import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { decodeShare, encodeShare, encodeShareV1, isoWeek } from "../src/sharecode.mjs";
import { scan } from "../src/safeshare.mjs";
import { scrubSecrets } from "../src/secrets.mjs";
import { INSTALL_URL, VERSION } from "../src/constants.mjs";
import { ROOT, tempSparelimitHome } from "./helpers.mjs";

const week = { score: 88, usd: 200, coldUSD: 10, overUSD: 6, setupUSD: 8, reworkUSD: 2 };

test("version 2: encode then decode gives the same numbers and the week, and the code is the readable shape from the plan", () => {
  const code = encodeShare(week, new Date(2026, 11, 2));
  assert.equal(code, "SL2-88-5-3-4-1-2026W49");
  assert.deepEqual(decodeShare(code), { version: 2, score: 88, coldPct: 5, overPct: 3, setupPct: 4, reworkPct: 1, week: "2026W49" });
  assert.deepEqual(decodeShare("  SL2-0-0-0-0-0-2025W01 "), { version: 2, score: 0, coldPct: 0, overPct: 0, setupPct: 0, reworkPct: 0, week: "2025W01" });
  assert.deepEqual(decodeShare("SL2-100-0-0-0-0-2026W53"), { version: 2, score: 100, coldPct: 0, overPct: 0, setupPct: 0, reworkPct: 0, week: "2026W53" });
});

test("version 1: the old shape still round trips, and says it is version 1", () => {
  const code = encodeShareV1(week, new Date(2026, 11, 2));
  assert.equal(code, "SL1-88-5-3-2026W49");
  assert.deepEqual(decodeShare(code), { version: 1, score: 88, coldPct: 5, overPct: 3, week: "2026W49" });
  assert.deepEqual(decodeShare("  SL1-0-0-0-2025W01 "), { version: 1, score: 0, coldPct: 0, overPct: 0, week: "2025W01" });
  assert.deepEqual(decodeShare("SL1-100-0-0-2026W53"), { version: 1, score: 100, coldPct: 0, overPct: 0, week: "2026W53" });
  assert.equal(encodeShareV1({ score: null, usd: 0, coldUSD: 0, overUSD: 0 }), null);
});

test("the two shapes are never mixed: each prefix takes only its own number of fields", () => {
  for (const bad of ["SL1-62-12-19-7-1-2026W49", "SL2-88-5-3-2026W49", "SL3-88-5-3-4-1-2026W49"]) assert.equal(decodeShare(bad), null, bad);
});

test("the ISO week follows the Thursday rule at the turn of the year", () => {
  assert.equal(isoWeek(new Date(2026, 0, 1)), "2026W01"); // a Thursday
  assert.equal(isoWeek(new Date(2024, 11, 30)), "2025W01"); // a Monday: its Thursday is in 2025
  assert.equal(isoWeek(new Date(2027, 0, 1)), "2026W53"); // a Friday: still the last week of 2026
});

test("a period with no score has no code", () => {
  assert.equal(encodeShare({ score: null, usd: 0, coldUSD: 0, overUSD: 0, setupUSD: 0, reworkUSD: 0 }), null);
  assert.equal(encodeShare({ score: 90, usd: 0, coldUSD: 0, overUSD: 0, setupUSD: 0, reworkUSD: 0 }), null);
});

test("every malformed shape, and every number out of range, is null", () => {
  for (const bad of [
    "", " ", "SL1", "SL2-88-5-3-2026W49", "sl1-88-5-3-2026W49", "SL1-88-5-3-2026w49", "SL1-88-5-3-2026-49", "SL1-88-5-3-2026W4", "SL1-88-5-3-26W49",
    "SL1-101-5-3-2026W49", "SL1-88-101-3-2026W49", "SL1-88-5-101-2026W49", "SL1-88-60-60-2026W49", "SL1--8-5-3-2026W49", "SL1-8.8-5-3-2026W49", "SL1-88-5-3-2026W00", "SL1-88-5-3-2026W54",
    "SL1-88-5-3-2023W49", "SL1-88-5-3-2101W49", "SL1-1000-5-3-2026W49", "SL1-88-5-3-2026W49-x", "SL1-88-5-3-2026W49\nSL1-1-1-1-2026W01", "SL1-88-5-3-2026W49 /Users/dana/secret",
    "SL2-101-5-3-4-1-2026W49", "SL2-88-101-3-4-1-2026W49", "SL2-88-5-3-4-101-2026W49", "SL2-88-30-30-30-30-2026W49", "SL2-88-5-3-4-1-2026W00", "SL2-88-5-3-4-1-2026W54", "SL2-88-5-3-4-1-2023W49", "SL2-88-5-3-4-1-2026w49", "SL2-88--5-3-4-1-2026W49", "SL2-88-5-3-4-2026W49-x", "SL2-88-5-3-4-1-2026W49 /Users/dana/secret",
    "x".repeat(500), null, undefined, 88, {}, ["SL1-88-5-3-2026W49"]
  ]) assert.equal(decodeShare(bad), null, JSON.stringify(bad));
});

test("an encoded code passes the share scanner and the secret scrubber unchanged, with no dollars and nothing finer than a week", () => {
  const code = encodeShare(week, new Date(2026, 11, 2));
  assert.deepEqual(scan(`My code: ${code}`, { names: ["dana"] }), []);
  assert.equal(scrubSecrets(code), code);
  assert.doesNotMatch(code, /\$|\d{4}-\d{2}-\d{2}|:/);
});

// a session from the last hour with enough spend to be scored (the fixture's dates are old)
const homeWithSession = () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "sparelimit-home-"));
  fs.mkdirSync(path.join(home, ".claude", "projects", "p"), { recursive: true });
  const lines = Array.from({ length: 6 }, (_, i) => JSON.stringify({ type: "assistant", sessionId: "22222222-2222-2222-2222-222222222222", timestamp: new Date(Date.now() - (10 - i) * 60e3).toISOString(), isSidechain: false, uuid: `a${i}`, requestId: `req_${i}`, message: { id: `msg_${i}`, model: "claude-sonnet-5-5", role: "assistant", content: [{ type: "text", text: "ok" }], usage: { input_tokens: 10, cache_creation_input_tokens: 2000, cache_read_input_tokens: 30_000_000, output_tokens: 500, cache_creation: { ephemeral_5m_input_tokens: 2000, ephemeral_1h_input_tokens: 0 } } } }));
  fs.writeFileSync(path.join(home, ".claude", "projects", "p", "s.jsonl"), lines.join("\n") + "\n");
  return home;
};
const sl = tempSparelimitHome();
const home = homeWithSession();
const run = (...args) => spawnSync(process.execPath, [path.join(ROOT, "sparelimit.mjs"), ...args], { encoding: "utf8", env: { ...process.env, HOME: home, SPARELIMIT_HOME: sl, SPARELIMIT_NO_CACHE: "1" } });

test("score --vs prints the decoded numbers only: a bad code gets one line and exit 1, and the raw text is never echoed", () => {
  const evil = "SL1-88-5-3-2026W49 /Users/dana/secret-project";
  const r = run("score", `--vs=${evil}`);
  assert.equal(r.status, 1);
  assert.doesNotMatch(r.stdout + r.stderr, /dana|secret-project|\/Users/);
  assert.match(r.stderr, /A code looks like SL2-62-12-19-7-1-2026W49/);
  assert.equal(r.stderr.trim().split("\n").length, 1);
  assert.equal(run("score", "--vs").status, 1);
  assert.equal(run("score", "--vs=").status, 1);
});

test("score --vs puts a good code beside your own week and says where the gap is", () => {
  const r = run("score", "--vs=SL1-99-0-0-2026W49");
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /theirs 2026W49/);
  assert.match(r.stdout, /Score\s+99 lean/);
  assert.match(r.stdout, /estimated/);
  assert.doesNotMatch(r.stdout, /NaN|undefined/);
});

test("score --badge writes only the badge, to the folder asked for, and prints the Markdown line", () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "sparelimit-badge-"));
  const r = run("score", "--badge", `--out=${out}`, "--share");
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(fs.readdirSync(out), ["sparelimit-score.svg"]);
  assert.match(r.stdout, /!\[sparelimit score\]\(sparelimit-score\.svg\)/);
  assert.match(r.stderr, /Share check: the badge has no home path/);
});

test("the install line on the card is the README's install line, from one constant", () => {
  assert.equal(INSTALL_URL, `https://github.com/rotemalt/sparelimit/releases/download/v${VERSION}/sparelimit-${VERSION}.tgz`);
  assert.ok(fs.readFileSync(path.join(ROOT, "README.md"), "utf8").includes(`npm install -g ${INSTALL_URL}`));
});

test("score --vs compares like with like: an SL2- code with your version 2 week, an SL1- code with your week under version 1", () => {
  const two = run("score", "--vs=SL2-99-0-0-0-0-2026W49");
  assert.equal(two.status, 0, two.stderr);
  assert.match(two.stdout, /Spent on starting context/);
  assert.match(two.stdout, /Spent on rework/);
  assert.doesNotMatch(two.stdout, /earlier score/);
  const one = run("score", "--vs=SL1-99-0-0-2026W49");
  assert.equal(one.status, 0, one.stderr);
  assert.match(one.stdout, /made with the earlier score, version 1/);
  assert.doesNotMatch(one.stdout, /Spent on starting context|Spent on rework/, "no version 2 part is put beside a version 1 code");
  assert.doesNotMatch(two.stdout + one.stdout, /NaN|undefined/);
});
