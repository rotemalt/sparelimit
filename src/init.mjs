/**
 * Compute the Claude Code settings.json changes that install the collector (status line) and the guard (hooks).
 * Pure function: never touches disk, so it is safe to unit test and to print as a dry run.
 *
 * - An existing status line is never overwritten: pass `chainExisting` to keep showing it through `sparelimit statusline --chain`.
 * - Existing hooks are preserved; ours are appended once (idempotent, recognised by the `sparelimit-managed` marker in the command).
 *
 * The marker is an argument, not a shell comment. Some hosts that run Claude Code's hooks (seen with Grok's agent) append the payload to the
 * command as a heredoc. A trailing comment hid that heredoc: the hook got no input, and the shell ran the payload itself as commands.
 */
const MARK = "sparelimit-managed";
const FLAG = `--${MARK}`;
const COMMENT_MARK = /\s*#\s*sparelimit-managed\s*$/;

/** True when settings still hold a command from before the marker became an argument. */
export function hasCommentMarker(/** @type {any} */ settings = {}) {
  const groups = Object.values(settings.hooks || {}).flat();
  const commands = [settings.statusLine?.command, ...groups.flatMap((/** @type {any} */ g) => (g?.hooks || []).map((/** @type {any} */ h) => h.command))];
  return commands.some((c) => typeof c === "string" && COMMENT_MARK.test(c));
}

/**
 * @param {any} [existing]
 * @param {{ sparelimitCmd?: string, chainExisting?: boolean, postHooks?: boolean }} [opts]
 */
export function buildSettingsPatch(existing = {}, { sparelimitCmd, chainExisting = false, postHooks = false } = {}) {
  const settings = JSON.parse(JSON.stringify(existing));
  const notes = [];

  const sl = existing.statusLine;
  const ours = sl?.command?.includes("statusline") && sl.command.includes(MARK);
  if (ours && sl.command.includes("--chain=")) {
    settings.statusLine.command = sl.command.replace(COMMENT_MARK, ` ${FLAG}`);
    notes.push("status line already managed by sparelimit (your chained line is kept)");
  } else if (!sl || ours) {
    settings.statusLine = { type: "command", command: `${sparelimitCmd} statusline ${FLAG}` };
    notes.push(ours ? "status line already managed by sparelimit (refreshed)" : "status line installed");
  } else if (chainExisting && sl.type === "command" && sl.command) {
    const quoted = `'${sl.command.replace(/'/g, `'\\''`)}'`;
    settings.statusLine = { ...sl, command: `${sparelimitCmd} statusline --chain=${quoted} ${FLAG}` };
    notes.push("existing status line kept and chained");
  } else {
    notes.push("SKIPPED status line: you already have one. Re-run with --chain-existing to keep it and add the collector.");
  }

  settings.hooks ||= {};
  let upgraded = 0;
  for (const list of Object.values(settings.hooks)) {
    for (const g of /** @type {any[]} */ (list)) {
      for (const h of g.hooks || []) {
        if (typeof h.command !== "string" || !COMMENT_MARK.test(h.command)) continue;
        h.command = h.command.replace(COMMENT_MARK, ` ${FLAG}`);
        upgraded += 1;
      }
    }
  }
  if (upgraded) notes.push(`${upgraded} hook command${upgraded > 1 ? "s" : ""} upgraded: with some agents (seen with Grok's), the old form let the shell run parts of a tool call`);
  // The post-tool hooks (failing-repeat detection, output trimming) cost one more process per tool call, so they are opt-in.
  /** @type {string[][]} */
  const events = [["UserPromptSubmit", "userpromptsubmit"], ["PreToolUse", "pretooluse"], ...(postHooks ? [["PostToolUse", "posttooluse"], ["PostToolUseFailure", "posttoolusefailure"]] : [])];
  for (const [event, arg] of events) {
    const list = (settings.hooks[event] ||= []);
    const has = list.some((/** @type {any} */ g) => (g.hooks || []).some((/** @type {any} */ h) => h.command?.includes(MARK)));
    if (!has) {
      list.push({ matcher: "*", hooks: [{ type: "command", command: `${sparelimitCmd} hook ${arg} ${FLAG}`, timeout: 5 }] });
      notes.push(`${event} hook installed`);
    } else notes.push(`${event} hook already installed`);
  }
  return { settings, notes };
}

/** Remove everything sparelimit installed. */
export function removeSparelimit(existing = {}) {
  const s = JSON.parse(JSON.stringify(existing));
  if (s.statusLine?.command?.includes(MARK)) delete s.statusLine;
  for (const ev of Object.keys(s.hooks || {})) {
    s.hooks[ev] = s.hooks[ev].filter((/** @type {any} */ g) => !(g.hooks || []).some((/** @type {any} */ h) => h.command?.includes(MARK)));
    if (!s.hooks[ev].length) delete s.hooks[ev];
  }
  if (s.hooks && !Object.keys(s.hooks).length) delete s.hooks;
  return s;
}
