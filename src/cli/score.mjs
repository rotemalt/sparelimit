/** `sparelimit score`: the efficiency score of a session, a day and a week. The arithmetic is in src/score.mjs. Reads logs; sends nothing. */
import { shareCheck } from "./share.mjs";
import { noLogsMessage } from "../emptystate.mjs";
import { METHOD_FOOTER } from "../constants.mjs";
import fs from "node:fs";
import path from "node:path";
import { SCORE, buildScore, buildWeekV1, lineText, tierOf } from "../score.mjs";
import { renderBadgeSvg } from "../card.mjs";
import { decodeShare } from "../sharecode.mjs";
import { clearScoreLock, scoreV2Notice, writeScore } from "../scorecache.mjs";
import { replayAll } from "../transcripts.mjs";

const usd = (/** @type {number} */ n) => `$${Math.round(n).toLocaleString("en-US")}`;
const usd2 = (/** @type {number} */ n) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const num = (/** @type {number | null} */ s) => (s == null ? "--" : String(s));

/** The line under the coach and week headings, or null when this week has too little work to score. @param {ReturnType<typeof buildScore>} s */
export function scoreHeadline(s) {
  return s.week.score == null ? null : `Score this week: ${s.week.score} [estimated]. \`sparelimit score\` has the days.`;
}

/** The headline for the coach and the week, read from the logs. Null when there is nothing to say. */
export function readScoreHeadline() {
  try {
    const all = replayAll();
    return all ? scoreHeadline(buildScore(all.results)) : null;
  } catch {
    return null;
  }
}

/**
 * @param {ReturnType<typeof buildScore>} s
 * @param {{ share?: boolean, besideScore?: BesideScore | null, notice?: string | null }} [opts] share: days and weeks only, nothing about the latest session; besideScore: the two lines kept out of the score; notice: the one line for the first 14 days of version 2
 */
export function renderScoreText(s, { share = false, besideScore = null, notice = null } = {}) {
  const line = (/** @type {string} */ k, /** @type {{ score: number | null, tier: string | null }} */ x, /** @type {string} */ rest = "") =>
    `${k.padEnd(18)}${num(x.score).padStart(3)}   ${(x.tier || "").padEnd(8)}${rest}`.trimEnd();
  const out = ["\n⚡ SPARELIMIT SCORE: the share of spend that did not leak  [estimated]", "──────────────────────────────────────────────────────────────"];
  if (!share) {
    const ses = s.session;
    out.push(
      ses
        ? line("This session", ses, ses.score == null ? (ses.reason || "not enough work to score yet") : `${usd2(ses.usd)}   leaks: ${usd2(ses.leakUSD)}`)
        : line("This session", { score: null, tier: null }, "no session yet")
    );
    out.push(line("Today", s.today), line("Yesterday", s.yesterday));
  }
  out.push(line("This week", s.week, s.change == null ? "" : `${s.change >= 0 ? "+" : ""}${s.change} on the week before`));
  out.push(`${`Last ${s.days.length} days`.padEnd(18)}   ${s.days.map((d) => num(d.score)).join(" ")}        (-- is a day with too little work to score)`);
  out.push(...leakTable(s.week), ...(besideScore ? besideLines(besideScore) : []));
  if (notice) out.push("", notice);
  out.push("", s.note, METHOD_FOOTER, "");
  return out.join("\n");
}


/** @typedef {{ lowRiskOpusUSD: number, lightAgents: number, lightAgentsUSD: number } | null} BesideScore */

/** The four leaks of the week, largest first, each with its dollars, its share of the week's spend and the command that acts on it. @param {ReturnType<typeof buildScore>["week"]} w */
export function leakTable(w) {
  if (!(w.usd > 0)) return [];
  const rows = [
    { name: "past the line", usd: w.overUSD, act: `start fresh before the line (${lineText()}): \`sparelimit act\`` },
    { name: "cold returns", usd: w.coldUSD, act: "before a break of an hour or more: `sparelimit act`" },
    { name: "starting context", usd: w.setupUSD, act: "remove what you do not use: `sparelimit setup`" },
    { name: "rework", usd: w.reworkUSD, act: "the files and commands: `sparelimit why`" }
  ].sort((a, b) => b.usd - a.usd);
  const out = ["", `${"Where this week's score went".padEnd(58)}[estimated]`];
  for (const r of rows) out.push(`  ${r.name.padEnd(17)}${usd2(r.usd).padStart(10)}${`${Math.round((100 * r.usd) / w.usd)}%`.padStart(6)}   ${r.act}`);
  return out;
}

/** What is kept out of the score, each with its own label. @param {NonNullable<BesideScore>} b */
export function besideLines(b) {
  const out = ["", "Beside the score (not counted in it), across all your logs:"];
  if (b.lowRiskOpusUSD > 0) out.push(`  Low-risk work on Opus: one tier down it would cost about ${usd(b.lowRiskOpusUSD)} less [estimated]. Quality is not measured, and a plan limit may weigh models differently than list prices do: \`sparelimit models\`.`);
  if (b.lightAgents > 0) out.push(`  ${b.lightAgents} subagent${b.lightAgents === 1 ? "" : "s"} made three calls or fewer (${usd2(b.lightAgentsUSD)} in all) [derived], mostly start-up cost: \`sparelimit delegate\`.`);
  return out.length > 2 ? out : [];
}

/** The two lines beside the score, from the summary the replay already built. @param {any} summary */
export function besideFrom(summary) {
  const low = Number(summary?.models?.tierSavingUSD?.low) || 0;
  const d = summary?.delegation;
  return { lowRiskOpusUSD: low, lightAgents: Number(d?.lightAgents) || 0, lightAgentsUSD: Number(d?.lightAgentsUSD) || 0 };
}

const CODE_HELP = "A code looks like SL2-62-12-19-7-1-2026W49: the score, then the share of spend that went to cold returns, past the line, the starting context and rework, and the week. Copy it from a card. (Older SL1- codes are read too.)";

/**
 * Their week (decoded from a code) beside yours, like with like: a version 2 code against your version 2 week, a version 1 code against your week
 * under version 1. Only the decoded numbers are printed, never the text that was typed.
 * @param {NonNullable<ReturnType<typeof decodeShare>>} theirs
 * @param {ReturnType<typeof buildScore>["week"]} mine your last 7 days under version 2
 * @param {ReturnType<typeof buildWeekV1>} [mineV1] your last 7 days under version 1, needed for an SL1- code
 */
export function renderVs(theirs, mine, mineV1) {
  const out = ["\n⚡ SPARELIMIT SCORE: your last 7 days against a shared code  [estimated]", "──────────────────────────────────────────────────────────────"];
  const v1 = theirs.version === 1;
  const me = v1 ? /** @type {NonNullable<typeof mineV1>} */ (mineV1) : mine;
  if (me.score == null) return [...out, `The code says ${theirs.score} (${tierOf(theirs.score)}) for ${theirs.week}. Your last 7 days have under $${SCORE.minUSD} of spend, which is too little work to score.`, ""].join("\n");
  if (v1) out.push("That code was made with the earlier score, version 1, which counted only cold returns and the line. Your week is shown under version 1 too, so the two are like for like; a newer card would show more.", "");
  const pct = (/** @type {number} */ x) => Math.round((100 * x) / me.usd);
  /** @type {{ key: string, label: string, theirs: number, mine: number, act: string }[]} */
  const parts = [
    { key: "cold", label: "Spent on cold returns (share)", theirs: theirs.coldPct, mine: pct(me.coldUSD), act: "Most of the gap is cold returns. Before a break of an hour or more: `sparelimit act`." },
    { key: "over", label: "Spent past the line (share)", theirs: theirs.overPct, mine: pct(me.overUSD), act: `Most of the gap is conversations carried past the line (${lineText()}). Start fresh near the line: \`sparelimit act\`.` }
  ];
  if (theirs.version === 2) {
    const m2 = /** @type {typeof mine} */ (me);
    parts.push(
      { key: "setup", label: "Spent on starting context (share)", theirs: theirs.setupPct, mine: pct(m2.setupUSD), act: "Most of the gap is the starting context. Remove what you do not use: `sparelimit setup`." },
      { key: "rework", label: "Spent on rework (share)", theirs: theirs.reworkPct, mine: pct(m2.reworkUSD), act: "Most of the gap is rework. The files and commands: `sparelimit why`." }
    );
  }
  const row = (/** @type {string} */ k, /** @type {string} */ a, /** @type {string} */ b) => `${k.padEnd(34)}${a.padStart(16)}${b.padStart(16)}`;
  out.push(row("", `theirs ${theirs.week}`, "yours, 7 days"), row("Score", `${theirs.score} ${tierOf(theirs.score)}`, `${me.score} ${me.tier}`), ...parts.map((p) => row(p.label, `${p.theirs}%`, `${p.mine}%`)), "");
  const gap = theirs.score - me.score;
  if (gap <= 0) out.push(gap === 0 ? "You are level with this code." : `You are ${-gap} point${gap === -1 ? "" : "s"} ahead of this code.`);
  else {
    out.push(`You are ${gap} point${gap === 1 ? "" : "s"} behind this code.`);
    const worst = parts.reduce((b, p) => (p.mine - p.theirs > b.mine - b.theirs ? p : b));
    if (worst.mine - worst.theirs <= 0) out.push("No part is larger for you: the difference is rounding.");
    else out.push(worst.act);
  }
  out.push("", "Two weeks of two people are not like for like: the work, the models and the plan differ. The score is the author's yardstick, not a grade.", METHOD_FOOTER, "");
  return out.join("\n");
}

/** @type {Record<string, (args: string[]) => Promise<void>>} */
export const commands = {
  "__refresh-score": async () => {
    try {
      const all = replayAll();
      if (all) writeScore(buildScore(all.results, { days: 7 }));
    } finally {
      clearScoreLock();
    }
  },
  "score": async (args) => {
    const all = replayAll();
    if (!all) {
      console.error(noLogsMessage());
      process.exit(1);
    }
    const vs = args.find((a) => a === "--vs" || a.startsWith("--vs="));
    if (vs) {
      const theirs = decodeShare(vs.slice(5));
      if (!theirs) {
        console.error(CODE_HELP);
        process.exit(1);
      }
      console.log(renderVs(theirs, buildScore(all.results).week, theirs.version === 1 ? buildWeekV1(all.results) : undefined));
      return;
    }
    if (args.includes("--badge")) {
      const w = buildScore(all.results).week;
      if (w.score == null) {
        console.error(`Your last 7 days have under $${SCORE.minUSD} of spend, which is too little work to score, so there is no badge yet.`);
        process.exit(1);
      }
      const dir = path.resolve(args.find((a) => a.startsWith("--out="))?.slice(6) || process.cwd());
      fs.mkdirSync(dir, { recursive: true });
      const svg = renderBadgeSvg({ value: w.score, tier: /** @type {string} */ (w.tier) });
      fs.writeFileSync(path.join(dir, "sparelimit-score.svg"), svg);
      console.log(`✓ Wrote ${path.join(dir, "sparelimit-score.svg")}: your last 7 days, ${w.score} (${w.tier}, estimated). It holds the score and a tier, nothing else.\nTo show it in a README, put the file next to it and add this line:\n\n![sparelimit score](sparelimit-score.svg)\n\nThe badge is a picture of one day's figure and does not update itself. Run this again to refresh it.`);
      if (args.includes("--share")) shareCheck(svg, "the badge");
      return;
    }
    const days = Math.min(60, Math.max(1, Number(args.find((a) => a.startsWith("--days="))?.slice(7)) || 7));
    const s = buildScore(all.results, { days });
    const share = args.includes("--share");
    if (args.includes("--json")) {
      const out = JSON.stringify(share ? { ...s, session: null, today: null, yesterday: null } : s, null, 2);
      console.log(out);
      if (share) shareCheck(out, "this score");
      return;
    }
    const out = renderScoreText(s, { share, besideScore: share ? null : besideFrom(all.summary), notice: share ? null : scoreV2Notice() });
    console.log(out);
    if (share) shareCheck(out, "this score");
  }
};
