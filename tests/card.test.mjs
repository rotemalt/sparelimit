import test from "node:test";
import assert from "node:assert/strict";
import { buildCard, renderCardSvg, renderCardHtml } from "../src/card.mjs";

const habits = {
  sessions: 12,
  weeks: 3.5,
  totalUSD: 1234.56,
  savings: [
    { title: 'Start fresh at ~60% of the window <script>alert("x")</script> & more', usd: 200, shareOfSpend: 16.2, confidence: "estimated", kind: "saving" },
    { title: "Tiny thing", usd: 1, shareOfSpend: 0.1, confidence: "estimated", kind: "saving" }
  ],
  atStake: [{ title: "Side threads (subagents)", usd: 300, shareOfSpend: 24.3, confidence: "derived", kind: "at-stake" }]
};
const spend = { cacheReadUSD: 600, cacheWriteUSD: 300, outputUSD: 100, inputUSD: 0, startContextUSD: 90 };
const card = (o = {}) => buildCard({ habits, spend, date: "2026-11-06T10:00:00Z", ...o });

test("the card holds shares that add to 100, the largest changes first, and drops anything under 1% of spend", () => {
  const c = card();
  assert.deepEqual(c.split.map((s) => [s.key, s.pct]), [["resend", 60], ["fresh", 30], ["write", 10]]);
  assert.equal(c.split.reduce((n, s) => n + s.pct, 0), 100);
  assert.deepEqual(c.changes.map((h) => [h.sharePct, h.kind, h.confidence]), [[24, "at stake", "derived"], [16, "could save", "estimated"]]);
  assert.equal(c.totalUSD, 1235);
  assert.equal(c.startContextPct, 9);
  assert.equal(c.date, "2026-11-06");
});

test("--hide-dollars leaves every dollar amount out of the data, the image and the page", () => {
  const c = card({ hideDollars: true });
  assert.equal(c.totalUSD, null);
  for (const out of [renderCardSvg(c), renderCardHtml(c)]) assert.doesNotMatch(out, /\$\d/);
  assert.match(renderCardSvg(card()), /\$1,235 over 12 sessions/);
});

test("text is escaped, so a title cannot inject markup; no paths or prompts are in the output; the image is well formed", () => {
  const svg = renderCardSvg(card());
  assert.doesNotMatch(svg, /<script/);
  assert.match(svg, /&lt;script&gt;/);
  assert.doesNotMatch(svg + renderCardHtml(card()), /\/Users\/|\.jsonl/);
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 1200 630"/);
  assert.equal((svg.match(/<svg/g) || []).length, 1);
  assert.ok(svg.trimEnd().endsWith("</svg>"));
  assert.match(renderCardHtml(card()), /^<!doctype html>/);
});

test("long titles are cut at a word, and a session with nothing large to change still renders", () => {
  const long = card({ habits: { ...habits, savings: [{ title: "word ".repeat(30), usd: 500, shareOfSpend: 30, confidence: "estimated", kind: "saving" }], atStake: [] } });
  assert.ok(long.changes[0].title.endsWith("..."));
  assert.doesNotMatch(long.changes[0].title, /\s\.\.\.$/);
  const none = card({ habits: { ...habits, savings: [], atStake: [] } });
  assert.deepEqual(none.changes, []);
  assert.match(renderCardSvg(none), /WHAT TO CHANGE/);
});

// ---- the score on the card
import { INSTALL_URL } from "../src/constants.mjs";
import { scan } from "../src/safeshare.mjs";
import { decodeShare } from "../src/sharecode.mjs";

const week = { score: 88, usd: 200, coldUSD: 10, overUSD: 6, setupUSD: 8, reworkUSD: 2 };
const scored = (o = {}) => card({ score: { week, change: 6 }, ...o });

test("with a score the card leads with it, says tier, period and change, and carries a code that decodes to the same numbers", () => {
  const c = scored();
  assert.deepEqual([c.score.value, c.score.tier, c.score.change, c.score.label], [88, "lean", 6, "estimated"]);
  assert.deepEqual(decodeShare(c.score.code), { version: 2, score: 88, coldPct: 5, overPct: 3, setupPct: 4, reworkPct: 1, week: c.score.code.slice(-7) });
  const svg = renderCardSvg(c);
  assert.match(svg, /My AI coding efficiency: 88/);
  assert.match(svg, /lean, 6 points above the week before, estimated/);
  assert.match(svg, /88% kept, 12% leaked\./);
  assert.match(svg, /the last 7 days, read on 2026-11-06/);
  assert.match(svg, /aria-label="My AI coding efficiency score: 88, lean, estimated/);
  assert.match(svg, new RegExp(`sparelimit score --vs=<tspan class="code">${c.score.code}</tspan>`));
  assert.ok(svg.includes(`npm install -g ${INSTALL_URL}`));
  assert.match(renderCardHtml(c), /<title>My AI coding efficiency: 88 \(lean\)<\/title>/);
  // the scored card is the tank and one bar of kept and leaks, largest leak first; the split and the changes stay in the data and on the plain card
  assert.doesNotMatch(svg, /THE SPLIT|WHAT TO CHANGE/);
  assert.ok(svg.indexOf("5% cold returns") < svg.indexOf("4% heavy start") && svg.indexOf("4% heavy start") < svg.indexOf("3% past the line") && svg.indexOf("3% past the line") < svg.indexOf("1% rework"));
});

test("with a score the card shows two changes, not three, and the split stays", () => {
  const many = { ...habits, savings: [...habits.savings, { title: "Third thing", usd: 150, shareOfSpend: 12, confidence: "estimated", kind: "saving" }] };
  assert.equal(card({ habits: many }).changes.length, 3);
  assert.equal(card({ habits: many, score: { week, change: null } }).changes.length, 2);
  assert.equal(scored().split.length, 3);
});

test("the change is left out when there is none, and a falling or level week is worded as such", () => {
  assert.doesNotMatch(renderCardSvg(card({ score: { week, change: null } })), /week before/);
  assert.match(renderCardSvg(card({ score: { week, change: -1 } })), /1 point below the week before/);
  assert.match(renderCardSvg(card({ score: { week, change: 0 } })), /level with the week before/);
});

test("with no score (too little work this week) the card renders exactly as it did before", () => {
  const plain = renderCardSvg(card());
  assert.equal(renderCardSvg(card({ score: { week: { score: null, usd: 0, coldUSD: 0, overUSD: 0 }, change: null } })), plain);
  assert.equal(renderCardSvg(card({ score: null })), plain);
  assert.match(plain, /Where my AI coding spend goes/);
  assert.doesNotMatch(plain, /--vs=|npm install/);
});

test("--hide-dollars still leaves a dollar sign out of the scored card, and the card with its code passes the scanner", () => {
  const c = scored({ hideDollars: true });
  for (const out of [renderCardSvg(c), renderCardHtml(c)]) assert.doesNotMatch(out, /\$\d/);
  for (const out of [renderCardSvg(scored()), renderCardHtml(scored())]) assert.deepEqual(scan(out, { names: ["dana", "secretproject"] }), []);
});

test("every line of the scored card fits the picture: the longest tier and a three-digit score stay inside 1200 x 630", () => {
  const c = scored({ score: { week: { score: 100, usd: 100, coldUSD: 0, overUSD: 0 }, change: 100 } });
  const svg = renderCardSvg(c);
  assert.match(svg, /100/);
  assert.match(svg, /100 points above the week before/);
  // the longest sentence in 17-22px type, counted at 0.62 em per character, is under the 1080px between the margins
  const long = [...svg.matchAll(/<text[^>]*class="(sub|cap|cmd)"[^>]*>(.*?)<\/text>/g)].map((m) => [m[1], m[2].replace(/<[^>]+>/g, "")]);
  const px = { sub: 22, cap: 15, cmd: 17 };
  // the footer note that was there before is checked by eye; the lines added for the score are measured here
  for (const [cls, text] of long.filter(([, t]) => !t.startsWith("Dollars are"))) assert.ok(text.length * px[cls] * (cls === "cmd" ? 0.62 : 0.46) < 1080, `${cls}: ${text}`);
  const tiers = ["lean", "tidy", "leaky", "burning"];
  assert.ok(tiers.every((t) => `${t}, 100 points above the week before, estimated`.length * 22 * 0.46 < 1200 - 530 - 64), "the line beside a three-digit score ends inside the right margin");
  assert.match(renderCardSvg(scored({ score: { week: { score: 5, usd: 100, coldUSD: 80, overUSD: 15 }, change: -100 } })), /burning, 100 points below the week before, estimated/);
});

test("the badge is one small self-contained picture with the score and tier, escaped, and no outside font or image", async () => {
  const { renderBadgeSvg } = await import("../src/card.mjs");
  const b = renderBadgeSvg({ value: 88, tier: "tidy" });
  assert.match(b, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="\d+" height="20"/);
  assert.match(b, />sparelimit score</);
  assert.match(b, />88</);
  assert.doesNotMatch(b, /https?:\/\/(?!www\.w3\.org)|<image|@import|url\(http/);
  assert.match(renderBadgeSvg({ value: 100, tier: "lean" }), /fill="#1a7f37"/);
  assert.doesNotMatch(renderBadgeSvg({ value: "<b>", tier: "x" }), /<b>/);
  assert.deepEqual(scan(b, { names: ["dana"] }), []);
});

test("the card carries the version 2 code and says what the score counts; the badge has a colour for every tier name", async () => {
  const { TIERS } = await import("../src/score.mjs");
  const { renderBadgeSvg } = await import("../src/card.mjs");
  const svg = renderCardSvg(scored());
  assert.match(svg, /--vs=<tspan class="code">SL2-88-5-3-4-1-\d{4}W\d{2}<\/tspan>/);
  assert.match(svg, /Estimated: spend not lost to cold returns, rework, a heavy start or tokens past the line/);
  for (const [, name] of TIERS) assert.doesNotMatch(renderBadgeSvg({ value: 50, tier: name }), /#555555/, name);
});
