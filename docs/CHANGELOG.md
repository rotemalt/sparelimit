# Changelog of the ledger's rules

The ledger is the judge: it decides which alerts count as a saving. A judge that changes its rules after seeing the work is not one, so the rules have a version, and this file is where each version is recorded.

**The policy.** Any change to a rule or a number in [RULES.md](RULES.md) is a new version. The new version gets a new entry here and in `rules-lock.json`. The entry of an earlier version is never edited: its numbers stay as they were, so anyone can see what was judged under which rules. A saving that was counted under one version is not recounted under another; `sparelimit ledger --json` prints the version it used.

A test fails if a rule or number changes without a new version, if an earlier version's entry in `rules-lock.json` is changed, or if a version has no entry in this file.

## Release 1.3.7 (released 2026-12-23)

- Sparelimit now works when it, or Node, is installed in a folder with a space or another special character in its path. The installed commands did not quote the path, so the hooks and the status line did not start. If that is you, run `sparelimit init --apply` once more: it repairs them. Checked on macOS; Windows paths are written in a form its shell accepts, but Windows is still not tested.
- `sparelimit doctor` now says when hook calls arrived empty in the last 7 days: Sparelimit saw nothing of those calls and let them through. It is the sign that was missed in the problem fixed in 1.3.6. Only a count and two times are kept, on your machine; `sparelimit init --apply` starts the count again.
- **Your settings file is never written over when it cannot be read.** With one comment, one extra comma or a missing bracket in `~/.claude/settings.json`, `sparelimit init --apply` took the file for empty, wrote a new one without your own settings (your deny rules included) and said "Wrote". A backup was saved next to it, but nothing told you to look. Now `init` and `init --uninstall` stop, say why and change nothing. If you think this happened to you: your old file is `~/.claude/settings.json.sparelimit-backup-<number>`. The same holds for Sparelimit's own config file (`budget`, `policy`, `clients`, `accounts`, `calibrate`, `value`).
- `sparelimit init --uninstall` now gives back everything of yours: the status line you had chained, and a hook of your own in the same group as ours. Before, both were removed. With nothing to remove it says so and writes nothing.
- After the Sparelimit folder was moved, or it was installed again somewhere else, `sparelimit init --apply` said "already installed" and left the commands pointing to the old place, where nothing ran. Now it points them to the copy you ran it from, and removes a hook that was installed twice. `sparelimit doctor` says when the commands start a file that is no longer there.
- A tool name or file name with control codes or line breaks in it is now shown as one plain line in the messages of the hooks.
- The optional count's two addresses now belong to the 1.3.7 release, as the rule says.
- The ledger's rules are unchanged: still rules version 1.

## Release 1.3.6 (released 2026-12-23)

- Sparelimit can now be installed as a Claude Code plugin. The plugin starts the same local MCP server as `sparelimit mcp` and adds one skill, "where my limit went".
- A new read-only MCP tool, `sparelimit_replay_past`: your AI tool can replay the sessions already on your machine and say where the spend went, how many sessions would have got a warning or a stop, and what coming back to a cold cache cost. It needs no active session and takes no arguments.
- The answer carries a label on every figure (derived or estimated) and says what it is not: a session that would have got a warning is not a saving.
- Privacy, said exactly: the plugin opens no connection. What the tool answers (totals and counts only: no prompts, no file names) becomes part of your conversation with your AI tool, like any tool answer.
- **Security fix. If you ever ran `sparelimit init --apply` with an earlier version, upgrade and run it once more.** It matters if an agent other than Claude Code also runs your Claude Code hooks. It was confirmed with Grok's agent; Cursor's agent has related hook code but was not tested. Claude Code itself passes the payload another way and is not affected.
  - What was wrong: the installed hook commands ended in a shell comment. Grok's agent appends the tool call to the command as a heredoc, so the comment hid it, and the shell then ran the tool call's text as commands. A backtick or `$(...)` in a file being written was executed, with your permissions.
  - The visible sign: every tool call blocked with "undefined was called N times in a row", because Sparelimit itself got no input.
  - What changed: the marker is now an ordinary argument, `sparelimit init --apply` upgrades old commands in place, and `sparelimit doctor` says when they are still the old form. `sparelimit allow` is not a workaround: it lifts the block, not the problem.
- A hook call that arrives without a readable payload is now allowed and not counted.
- Running `sparelimit init` again keeps a status line you had chained.
- The optional count's two addresses now belong to the 1.3.6 release, as the rule says.
- The ledger's rules are unchanged: still rules version 1.

## Release 1.3.5 (released 2026-12-07)

- `sparelimit card` can now cover more than the last 7 days: `--days=N` (1 to 366), `--month=2026-10` for one calendar month, or `--from=2026-10-01 [--to=2026-10-31]` for a range of days. Days are your local calendar days, as in the score.
- A card for another period names it, compares with the period before (the previous calendar month for a month, the same number of days straight before for the others), and says how many sessions it comes from. Its last line is the command that makes the same card, not a compare code: a code is only made for a week, so the last 7 days is still the only card with one.
- A wrong or impossible period (a month that has not started, a start after the end, more than 366 days, options mixed) stops with a one-line reason and writes nothing.
- The optional count's two addresses now belong to the 1.3.5 release, as the rule says.
- The ledger's rules are unchanged: still rules version 1.

## Release 1.3.4 (released 2026-12-04)

- `sparelimit card` now also writes `sparelimit-card.png`, a picture you can post (social sites do not take an SVG). It is drawn by a Chrome, Edge or Chromium that is already on your machine, in headless mode, from the local card file: nothing is downloaded or installed, and the browser is started with its background network features off. With no browser, or with `--no-png`, the card is still written as an image (SVG) and a page, and the command says how to get a picture by hand.
- The privacy page says this.
- The optional count's two addresses now belong to the 1.3.4 release, as the rule says.
- The ledger's rules are unchanged: still rules version 1.

## Release 1.3.3 (released 2026-12-04)

- `sparelimit card` now leaves dollar amounts out by default, so a card is safe to post as it comes. `sparelimit card --with-dollars` shows them. `--hide-dollars` is still accepted and changes nothing, because that is now the default.
- The optional count's two addresses now belong to the 1.3.3 release, as the rule says.
- The ledger's rules are unchanged: still rules version 1.

## Release 1.3.2 (released 2026-12-04)

- The optional count is stricter about consent. If `DO_NOT_TRACK` is set (any non-empty value other than 0, false or no) or `SPARELIMIT_COUNT` is 0, false, off, disabled or no, nothing is asked and nothing is requested, even after a yes.
- A yes now records, on your machine only, the tool version, the privacy-page date and whether the offer was shown. `sparelimit count show` and `sparelimit count status` print that record and when a request was last attempted.
- The offer text and the privacy page say who sees what: the author sees only GitHub's public download totals, and GitHub handles the download request under its own privacy statement.
- The optional count's two addresses now belong to the 1.3.2 release, as the rule says.
- The ledger's rules are unchanged: still rules version 1.

## Release 1.3.1 (released 2026-12-02)

- The card with a score is redrawn. The number is drawn as a tank filled to its own level (63 is 63% full), and under it one bar shows the week's spend: what was kept, then the leaks, largest first. It is on light paper and uses system fonts only. The split and the list of changes are no longer on the scored card; they are in `sparelimit coach` and on the card of a week with too little work to score, which is unchanged.
- The README and the finding in the package are the 2026-12-02 run.
- The optional count's two addresses now belong to the 1.3.1 release, as the rule says.
- The ledger's rules are unchanged: still rules version 1.

## Release 1.3.0 (released 2026-12-02)

- The score is now version 2. **Every score, including past weeks, is lower than under version 1, because more is counted, not because anything got worse.** The share of spend that did not leak is now taken against four leaks instead of two: cold returns (the extra cost of the first message after a break long enough for the cache to expire), rework (the later calls in a rewrite loop of one file, and the later failures of a command that kept failing), the starting context (what a session carries above a bare start of 40k tokens before you type anything, re-sent on each message), and the tokens past the line. Each part takes from what is left of a response's cost, in that order, so nothing is counted twice. `sparelimit method score` has the formula, and the things left out on purpose (a charge for resetting, light subagents, model choice, and file reads that are already inside the past-the-line part).
- Subagent threads are judged by the same line as the main conversation, and a session of under 20 responses has no score of its own ("too short to score"): its responses still count in its day and week. Before, a short session scored 100 only because it had no room to leak.
- The line is 60% of the window, at most 200k tokens. The cap is there because 60% of a 1M window is 600k tokens, more than a standard window holds, so on a large window almost nothing would have counted. On a 200k window the line is still 120k.
- The reset advice speaks at the same line (60% of the window or 200k tokens, whichever is less), so the score and the alert agree. That was already so in 1.2.0.
- `sparelimit score` lists where the week's score went, largest first, with the dollars, the share of the week's spend and the command that acts on each. Under it, two things that are kept out of the number and labelled on their own: what low-risk work on Opus would cost one tier down (estimated, with the caution that quality is not measured), and the subagents that made three calls or fewer (derived). The daily hook line names the largest of the four leaks and its command.
- Cards carry a code that starts with `SL2-`: the score, the shares of spend that went to cold returns, past the line, the starting context and rework, and the week. `sparelimit score --vs=<code>` compares like with like: an `SL2-` code with your version 2 week, an older `SL1-` code with your week under version 1, with a line saying it was made with the earlier score. It never compares across versions. For the first 14 days after the upgrade `sparelimit score` says that the numbers are lower and why.
- The replay's per-response record now holds each response's share of rework, so cached replays are rebuilt once. The modelled "could save" figures are unchanged.
- The ledger's rules are unchanged: still rules version 1.

## Release 1.2.1 (released 2026-12-02)

- A fix to 1.2.0's plan calibration. A single fresh reading after a long gap was outvoted by the old ones, because three recent readings were needed before the old ones were dropped. Now, with fewer than three readings within seven days of the newest, the readings within 21 days of the newest are used, so one new reading after a plan change replaces the stale ones.
- The optional count's two addresses now belong to the 1.2.1 release, as the rule says.
- The ledger's rules are unchanged: still rules version 1.

## Release 1.2.0 (released 2026-12-02)

- The price list is refreshed (2026-12-02) and now has `claude-fable-5-2` and `claude-mythos-5-2`. Before, their responses were priced at the default model's rates and marked estimated, which understated them.
- Plan limits follow a plan change: when at least three calibration points lie within seven days of the newest, only those are used, and `sparelimit plan` says so when a limit was last calibrated over 21 days ago. `sparelimit calibrate --auto` asks once for the Claude Desktop app's own readings to be used from then on (`--auto=off` stops it).
- An efficiency score from 0 to 100 for a session, a day and a week: `sparelimit score`. It is the share of spend that did not go to a cold return or to a conversation carried past 60% of the window, at most 200k tokens (60% of a 1M window is 600k, more than a standard window holds), the two things Sparelimit already warns about while you work. Each response's cost lands in at most one of the two, so the parts add up. It is estimated and it is the author's yardstick, not a grade of your work: a short session scores 100 because it had no room to leak, and under $1 of spend a period is not scored. The coach and the weekly summary start with the week's score.
- One line a day in the hook: yesterday's score, or your best week of the last eight. It never goes on a prompt that already carries a warning, a coach message or the weekly digest line, it is built in the background like the digest, and it is not counted as an alert. Switch it off with `{ "score": { "enabled": false } }` in `~/.sparelimit/config.json`. The weekly digest line now carries the week's score, and Sparelimit's own status line ends with ` · score 88` (off with `{ "score": { "statusline": false } }`).
- `sparelimit value` ends with a month-by-month table: tokens, list-price dollars, dollars per million tokens, what the plan cost per million tokens used, and how many list-price dollars one point of the 5-hour limit covered, so you can see whether the limit buys less than it did. The plan price is given once with `--plan` and remembered; without one the table still prints, without the two plan columns. The limit column needs 3 readings in a month and is estimated. `--months=N` picks how many months (1 to 24).
- The card leads with your score for the last 7 days and carries a short code such as `SL1-88-5-3-2026W49` (the score, two shares of spend and the week: no dollars, no day, no name). `sparelimit score --vs=<code>` puts your last 7 days beside someone else's code on your own machine, and `sparelimit score --badge` writes a small badge for a README. Nothing is sent anywhere and nothing is unlocked by sharing.
- The replay's per-response record now holds tokens by class, so cached replays are rebuilt once.
- The optional count's two addresses now belong to the 1.2.0 release, as the rule says.
- The reset advice now speaks at 60% of the window or 200k tokens on a larger window, whichever is less, so it is no longer silent on a 1M window until 600k (`{ "coach": { "resetAtTokens": null } }` turns the cap off). The replay's "reset at 60%" model and the context-window warning are unchanged.
- The ledger's rules are unchanged: still rules version 1.

## Release 1.1.0 (released 2026-11-26)

- An optional count, off unless you say yes: `sparelimit count on|off|status|show`. After a yes, one download of a one-byte release file once, and at most one a day when a saving is counted. The offer is made once, in an interactive terminal, after the first `sparelimit replay` or `sparelimit week` (or when the ledger shows a counted saving).
- The release file is now the main way to install.
- The ledger's rules are unchanged: still rules version 1.

## Version 1 (written down on 2026-11-26)

The rules the ledger has used since it was built (the first counted alert in the author's log is from 2026-11-05). They were not changed to fit any result. What was written down on 2026-11-26 is the record of them: the numbers that were already in the code, gathered into one table, and a fingerprint of that table.

| Name | Value |
| :--- | :--- |
| `clusterGapMin` | 30 |
| `resetDropRatio` | 0.65 |
| `resetWithinResponses` | 15 |
| `minPreResponses` | 5 |
| `preResponses` | 10 |
| `postResponses` | 30 |
| `minPost` | 10 |
| `restartWithinMin` | 60 |
| `restartStartRatio` | 0.5 |
| `pendingHours` | 3 |
| `coldRestartWithinMin` | 45 |
| `coldCheckMin` | 5 |
| `coldPendingHours` | 1 |
| `coldFirstResponses` | 3 |
| `rateMinutes` | 30 |
| `rateSlowdown` | 0.7 |
| `rateMinBeforeUSD` | 0.5 |
| `rateMinResponses` | 5 |


Before this version, seven of these numbers (`clusterGapMin`, `resetWithinResponses`, `minPreResponses`, `restartStartRatio`, `coldCheckMin`, `coldPendingHours`, `coldFirstResponses`) were written inside the code instead of in the table. Their values did not change. In the `--json` output of a counted cold-cache entry, the field `after.first3ResponsesUSD` is now `after.firstResponsesUSD`, with the number of responses beside it.
