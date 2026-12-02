/** `sparelimit score`: the efficiency score of a session, a day and a week. The arithmetic is in src/score.mjs. Reads logs; sends nothing. */
import { shareCheck } from "./share.mjs";
import { noLogsMessage } from "../emptystate.mjs";
import { METHOD_FOOTER } from "../constants.mjs";
import fs from "node:fs";
import path from "node:path";
import { SCORE, buildScore, lineText, tierOf } from "../score.mjs";
import { renderBadgeSvg } from "../card.mjs";
import { decodeShare } from "../sharecode.mjs";
import { clearScoreLock, writeScore } from "../scorecache.mjs";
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
 * @param {{ share?: boolean }} [opts] share: days and weeks only, nothing about the latest session
 */
export function renderScoreText(s, { share = false } = {}) {
  const line = (/** @type {string} */ k, /** @type {{ score: number | null, tier: string | null }} */ x, /** @type {string} */ rest = "") =>
    `${k.padEnd(18)}${num(x.score).padStart(3)}   ${(x.tier || "").padEnd(8)}${rest}`.trimEnd();
  const out = ["\n⚡ SPARELIMIT SCORE: the share of spend that did not leak  [estimated]", "──────────────────────────────────────────────────────────────"];
  if (!share) {
    const ses = s.session;
    out.push(
      ses
        ? line("This session", ses, ses.score == null ? "not enough work to score yet" : `${usd2(ses.usd)}   leaks: ${usd2(ses.leakUSD)} (cold returns ${usd2(ses.coldUSD)}, over the line ${usd2(ses.overUSD)})`)
        : line("This session", { score: null, tier: null }, "no session yet")
    );
    out.push(line("Today", s.today), line("Yesterday", s.yesterday));
  }
  out.push(line("This week", s.week, s.change == null ? "" : `${s.change >= 0 ? "+" : ""}${s.change} on the week before`));
  out.push(`${`Last ${s.days.length} days`.padEnd(18)}   ${s.days.map((d) => num(d.score)).join(" ")}        (-- is a day with too little work to score)`);
  if (s.biggestLeak === "cold") out.push(`Largest leak this week: ${s.week.coldReturns} cold returns, ${usd(s.week.coldUSD)}. Before a break of an hour or more: \`sparelimit act\`.`);
  else if (s.biggestLeak === "over") out.push(`Largest leak this week: ${s.week.responsesOverLine.toLocaleString("en-US")} responses past the line (${lineText()}), ${usd(s.week.overUSD)}. Start fresh near the line: \`sparelimit act\`.`);
  out.push("", s.note, METHOD_FOOTER, "");
  return out.join("\n");
}

const CODE_HELP = "A code looks like SL1-88-5-3-2026W49: the score, the share of spend that went to cold returns, the share past the line, and the week. Copy it from a card.";

/**
 * Their week (decoded from a code) beside yours. Only the decoded numbers are printed, never the text that was typed.
 * @param {{ score: number, coldPct: number, overPct: number, week: string }} theirs
 * @param {ReturnType<typeof buildScore>["week"]} mine your last 7 days
 */
export function renderVs(theirs, mine) {
  const out = ["\n⚡ SPARELIMIT SCORE: your last 7 days against a shared code  [estimated]", "──────────────────────────────────────────────────────────────"];
  if (mine.score == null) return [...out, `The code says ${theirs.score} (${tierOf(theirs.score)}) for ${theirs.week}. Your last 7 days have under $${SCORE.minUSD} of spend, which is too little work to score.`, ""].join("\n");
  const pct = (/** @type {number} */ x) => Math.round((100 * x) / mine.usd);
  const myCold = pct(mine.coldUSD);
  const myOver = pct(mine.overUSD);
  const row = (/** @type {string} */ k, /** @type {string} */ a, /** @type {string} */ b) => `${k.padEnd(34)}${a.padStart(16)}${b.padStart(16)}`;
  out.push(row("", `theirs ${theirs.week}`, "yours, 7 days"), row("Score", `${theirs.score} ${tierOf(theirs.score)}`, `${mine.score} ${mine.tier}`), row("Spent on cold returns (share)", `${theirs.coldPct}%`, `${myCold}%`), row("Spent past the line (share)", `${theirs.overPct}%`, `${myOver}%`), "");
  const gap = theirs.score - mine.score;
  if (gap <= 0) out.push(gap === 0 ? "You are level with this code." : `You are ${-gap} point${gap === -1 ? "" : "s"} ahead of this code.`);
  else {
    const coldGap = myCold - theirs.coldPct;
    const overGap = myOver - theirs.overPct;
    out.push(`You are ${gap} point${gap === 1 ? "" : "s"} behind this code.`);
    if (coldGap <= 0 && overGap <= 0) out.push("Neither part is larger for you: the difference is rounding.");
    else if (coldGap >= overGap) out.push(`Most of the gap is cold returns: ${myCold}% of your spend against ${theirs.coldPct}%. Before a break of an hour or more: \`sparelimit act\`.`);
    else out.push(`Most of the gap is conversations carried past the line (${lineText()}): ${myOver}% of your spend against ${theirs.overPct}%. Start fresh near the line: \`sparelimit act\`.`);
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
      console.log(renderVs(theirs, buildScore(all.results).week));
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
    const out = renderScoreText(s, { share });
    console.log(out);
    if (share) shareCheck(out, "this score");
  }
};
