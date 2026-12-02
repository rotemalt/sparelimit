/** `sparelimit score`: the efficiency score of a session, a day and a week. The arithmetic is in src/score.mjs. Reads logs; sends nothing. */
import { shareCheck } from "./share.mjs";
import { noLogsMessage } from "../emptystate.mjs";
import { METHOD_FOOTER } from "../constants.mjs";
import { SCORE, buildScore } from "../score.mjs";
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
  else if (s.biggestLeak === "over") out.push(`Largest leak this week: ${s.week.responsesOverLine} responses past ${SCORE.linePct}% of the window, ${usd(s.week.overUSD)}. Start fresh near the line: \`sparelimit act\`.`);
  out.push("", s.note, METHOD_FOOTER, "");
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
