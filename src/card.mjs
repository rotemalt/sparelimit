/**
 * Shareable report card (D8): one image (SVG, 1200 x 630, the size social sites show) and one self-contained HTML page, from the same
 * data as `sparelimit coach`. It carries no prompts, no project names and no paths: only totals, shares and the labels Sparelimit puts on every
 * number. `hideDollars` shows shares only (for a client or a post where the amounts are private).
 */
import { INSTALL_URL } from "./constants.mjs";
import { SCORE, tierOf } from "./score.mjs";
import { encodeShare } from "./sharecode.mjs";

const esc = (/** @type {any} */ t) => String(t).replace(/[&<>"']/g, (c) => /** @type {Record<string, string>} */ ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const usd0 = (/** @type {number} */ n) => `$${Math.round(n).toLocaleString("en-US")}`;

/**
 * @param {{ habits: any, spend: any, date?: Date | string, hideDollars?: boolean, score?: { week: any, change?: number | null } | null }} p
 *   score: the `week` object of buildScore and its change on the week before. With no score (too little work this week) the card is the one it always was.
 */
export function buildCard({ habits, spend, date = new Date(), hideDollars = false, score = null }) {
  const total = (spend.cacheReadUSD || 0) + (spend.cacheWriteUSD || 0) + (spend.outputUSD || 0) + (spend.inputUSD || 0);
  const share = (/** @type {any} */ x) => (total ? Math.round((x / total) * 100) : 0);
  const resend = share(spend.cacheReadUSD || 0);
  const output = share(spend.outputUSD || 0);
  const code = score?.week && score.week.score != null ? encodeShare(score.week, date) : null;
  const scored = code != null;
  const rows = [
    { key: "resend", label: "Re-sending the conversation", pct: resend },
    { key: "fresh", label: "Adding new content to it", pct: Math.max(0, 100 - resend - output) },
    { key: "write", label: "What the AI writes", pct: output }
  ];
  const changes = [...(habits.savings || []), ...(habits.atStake || [])]
    .filter((h) => h.shareOfSpend >= 1)
    .sort((a, b) => b.usd - a.usd)
    .slice(0, scored ? 2 : 3)
    .map((h) => ({ title: h.title.length > 74 ? h.title.slice(0, 74).replace(/\s+\S*$/, "") + "..." : h.title, sharePct: Math.round(h.shareOfSpend), usd: Math.round(h.usd), confidence: h.confidence, kind: h.kind === "saving" ? "could save" : "at stake" }));
  return {
    date: new Date(date).toISOString().slice(0, 10),
    sessions: habits.sessions,
    weeks: habits.weeks,
    totalUSD: hideDollars ? null : Math.round(habits.totalUSD),
    startContextPct: share(spend.startContextUSD || 0),
    split: rows,
    changes,
    hideDollars,
    score: score && code ? { value: score.week.score, tier: tierOf(score.week.score), change: score.change ?? null, code, label: "estimated" } : null,
    note: "Dollars are API-equivalent at list price. 'Could save' rows are modelled and overlap; 'at stake' rows are spend in an area, not a saving."
  };
}

const COLORS = { bg: "#0a111c", fg: "#e8eef7", muted: "#93a3b8", blue: "#7b97ff", cyan: "#4cc9f0", green: "#6ee7a0", line: "#243247" };
const SPLIT_COLORS = [COLORS.blue, COLORS.cyan, COLORS.green];

/** The sentence under the score headline: tier, period, and the change on the week before when there is one. @param {any} sc */
const scoreSub = (sc) => `${sc.tier} · the last 7 days${sc.change == null ? "" : sc.change === 0 ? " · level with the week before" : ` · ${Math.abs(sc.change)} point${Math.abs(sc.change) === 1 ? "" : "s"} ${sc.change > 0 ? "above" : "below"} the week before`} · estimated`;

export function renderCardSvg(/** @type {any} */ c) {
  const W = 1200;
  const sc = c.score;
  const barX = 60;
  const barW = 1080;
  // with a score the headline leads and the split moves down a little to make room for the install line; without one the card is as it always was
  const y = sc ? { sec: 196, bar: 210, legend: 278, chg: 322, row: 358, step: 58, ask: 470, ask1: 496, ask2: 520, rule: 538, f1: 562, f2: 586, f3: 610 } : { sec: 180, bar: 196, legend: 262, chg: 342, row: 388, step: 60, ask: 0, ask1: 0, ask2: 0, rule: 552, f1: 582, f2: 608, f3: 0 };
  let x = barX;
  const bars = c.split.map((/** @type {any} */ s, /** @type {any} */ i) => {
    const w = Math.round((s.pct / 100) * barW);
    const seg = `<rect x="${x}" y="${y.bar}" width="${w}" height="34" fill="${SPLIT_COLORS[i]}"/>`;
    x += w;
    return seg;
  }).join("");
  const legend = c.split.map((/** @type {any} */ s, /** @type {any} */ i) => `<g transform="translate(${60 + i * 370} ${y.legend})"><rect width="16" height="16" y="-13" fill="${SPLIT_COLORS[i]}"/><text x="26" class="cap">${esc(s.pct)}% ${esc(s.label)}</text></g>`).join("");
  const changes = c.changes.map((/** @type {any} */ h, /** @type {any} */ i) => `<g transform="translate(60 ${y.row + i * y.step})"><text class="pc">${esc(h.sharePct)}%</text><text x="110" class="ch">${esc(h.title)}</text><text x="110" y="26" class="cap">${esc(h.kind)}${c.hideDollars ? "" : ` ${esc(usd0(h.usd))}`} · ${esc(h.confidence)}</text></g>`).join("");
  const head = c.hideDollars ? `${esc(c.sessions)} sessions over ${esc(c.weeks)} weeks` : `${esc(usd0(c.totalUSD))} over ${esc(c.sessions)} sessions and ${esc(c.weeks)} weeks`;
  const title = sc ? `My AI coding efficiency: ${sc.value}` : "Where my AI coding spend goes";
  const aria = sc ? `My AI coding efficiency score: ${sc.value}, ${sc.tier}, estimated. ${c.split[0].pct} percent of spend is re-sending the conversation` : `Where my AI coding spend goes: ${c.split[0].pct} percent re-sending the conversation`;
  const top = sc
    ? `<text x="60" y="84" class="h">${esc(title)}</text>
<text x="60" y="122" class="sub">${esc(scoreSub(sc))}</text>
<text x="60" y="156" class="cap">Where my spend goes: ${head}</text>`
    : `<text x="60" y="84" class="h">${esc(title)}</text>
<text x="60" y="124" class="sub">${head}</text>`;
  const ask = sc
    ? `<text x="60" y="${y.ask}" class="sec">WHAT IS YOURS?</text>
<text x="60" y="${y.ask1}" class="cmd">npm install -g ${esc(INSTALL_URL)}</text>
<text x="60" y="${y.ask2}" class="cmd">sparelimit score --vs=<tspan class="code">${esc(sc.code)}</tspan></text>
`
    : "";
  const scoreNote = sc ? `<text x="60" y="${y.f3}" class="cap">The score is estimated: the share of spend that did not go to a cold return or to a conversation past ${SCORE.linePct}% of the window.</text>\n` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} 630" width="${W}" height="630" role="img" aria-label="${esc(aria)}">
<style>text{font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;fill:${COLORS.fg}}.h{font-size:44px;font-weight:700}.sub{font-size:22px;fill:${COLORS.muted}}.cap{font-size:18px;fill:${COLORS.muted}}.pc{font-size:38px;font-weight:700;fill:${COLORS.blue}}.ch{font-size:22px}.sec{font-size:16px;letter-spacing:.12em;fill:${COLORS.muted}}.cmd{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:17px}.code{fill:${COLORS.green};font-weight:700}</style>
<rect width="${W}" height="630" fill="${COLORS.bg}"/>
${top}
<text x="60" y="${y.sec}" class="sec">THE SPLIT</text>
${bars}${legend}
<text x="60" y="${y.chg}" class="sec">WHAT TO CHANGE, LARGEST FIRST</text>
${changes}
${ask}<line x1="60" x2="1140" y1="${y.rule}" y2="${y.rule}" stroke="${COLORS.line}"/>
<text x="60" y="${y.f1}" class="cap">Read from my own session logs by Sparelimit on ${esc(c.date)}.</text>
<text x="60" y="${y.f2}" class="cap">${esc(c.note)}</text>
${scoreNote}</svg>`;
}

const BADGE_FILL = /** @type {Record<string, string>} */ ({ lean: "#1a7f37", tidy: "#0969da", leaky: "#9a6700", burning: "#cf222e" });

/**
 * A small badge for a profile or a project README: `sparelimit score | 88`, coloured by tier. Self-contained: no outside font or image.
 * @param {{ value: number, tier: string }} b
 */
export function renderBadgeSvg({ value, tier }) {
  const label = "sparelimit score";
  const v = String(value);
  const lw = 112;
  const rw = 16 + v.length * 8;
  const w = lw + rw;
  const fill = BADGE_FILL[tier] || "#555555";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="20" viewBox="0 0 ${w} 20" role="img" aria-label="${esc(`${label}: ${v}, ${tier}, estimated`)}">
<title>${esc(`${label}: ${v} (${tier}, estimated)`)}</title>
<clipPath id="r"><rect width="${w}" height="20" rx="3"/></clipPath>
<g clip-path="url(#r)"><rect width="${lw}" height="20" fill="#24292f"/><rect x="${lw}" width="${rw}" height="20" fill="${fill}"/></g>
<g fill="#ffffff" font-family="Verdana,DejaVu Sans,sans-serif" font-size="11" text-anchor="middle"><text x="${lw / 2}" y="14">${esc(label)}</text><text x="${lw + rw / 2}" y="14" font-weight="700">${esc(v)}</text></g>
</svg>
`;
}

export function renderCardHtml(/** @type {any} */ c) {
  const svg = renderCardSvg(c);
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(c.score ? `My AI coding efficiency: ${c.score.value} (${c.score.tier})` : "My AI coding spend: report card")}</title>
<style>body{margin:0;background:#0a111c;color:#e8eef7;font:16px/1.6 system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;padding:16px;box-sizing:border-box}main{max-width:1200px;width:100%}svg{width:100%;height:auto;display:block;border-radius:12px}p{color:#93a3b8;font-size:14px}</style></head>
<body><main>${svg}<p>Made with Sparelimit from local session logs. No prompts, project names or paths are in this page.</p></main></body></html>
`;
}
