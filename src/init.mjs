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

const quote = (/** @type {string} */ s) => `'${s.replace(/'/g, () => "'\\''")}'`;

/**
 * One path as one shell word: quoted only when it holds something a shell would act on, such as a space, so ordinary installs keep the same command.
 * On Windows the hooks run in Git Bash, which drops unquoted backslashes; Node takes forward slashes there as well.
 */
export function shellWord(/** @type {string} */ file, platform = process.platform) {
  const p = platform === "win32" ? file.replace(/\\/g, "/") : file;
  return /^[A-Za-z0-9_@%+:,./-]+$/.test(p) ? p : quote(p);
}

/** The start of every installed command: node, then sparelimit.mjs. */
export const sparelimitCommand = (/** @type {string} */ nodeBin, /** @type {string} */ self, platform = process.platform) => `${shellWord(nodeBin, platform)} ${shellWord(self, platform)}`;

const unquote = (/** @type {string} */ word) => word.replace(/'([^']*)'|\\(')/g, (_, inside, q) => inside ?? q);
const isOurs = (/** @type {any} */ command) => typeof command === "string" && command.includes(MARK);
const isObject = (/** @type {any} */ v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);
/** Any part of the settings may hold something unexpected: what is not a list is read as an empty one, and never written. */
const asList = (/** @type {any} */ v) => (Array.isArray(v) ? v : []);

/** The command strings in the settings: the status line's, then every hook's. */
function commandsIn(/** @type {any} */ settings) {
  const hooks = isObject(settings?.hooks) ? Object.values(settings.hooks).flatMap(asList).flatMap((g) => asList(g?.hooks)) : [];
  return [settings?.statusLine, ...hooks].map((h) => h?.command).filter((c) => typeof c === "string");
}

/**
 * How an installed command starts: the user's own variables if any, node, sparelimit.mjs. The second form is one from before paths were quoted, with
 * spaces in them. A command the user put something else in front of (`timeout 5 node ...`) fits neither, and is left as it is.
 */
const VARS = String.raw`((?:[A-Za-z_]\w*=(?:'[^']*'|"[^"]*"|[^\s'"])*\s+)*)`;
const WORD = String.raw`(?:\\'|\\(?!')|[^\s'"\\]|'[^']*')+`;
const START = new RegExp(String.raw`^${VARS}(${WORD}) (${WORD}) (?=(?:hook|statusline) )`);
const UNQUOTED_START = new RegExp(String.raw`^${VARS}(\/(?:(?! ['"]?\/).)*) (\/(?:(?! ['"]?\/).)*?) (?=(?:hook|statusline) )`);

/** @returns {{ vars: string, node: string, self: string, rest: string } | null} the parts of an installed command, or null when it is not one we wrote */
function parseCommand(/** @type {any} */ command) {
  if (!isOurs(command)) return null;
  for (const form of [START, UNQUOTED_START]) {
    const m = command.match(form);
    if (!m) continue;
    const [node, self] = form === START ? [unquote(m[2]), unquote(m[3])] : [m[2], m[3]];
    if (/(^|[\\/])node[^\\/ ]*$/i.test(node) && /[\\/]sparelimit\.mjs$/.test(self)) return { vars: m[1], node, self, rest: command.slice(m[0].length) };
  }
  return null;
}

/** The files the installed commands start (node and sparelimit.mjs), each once. When one is gone, the commands start nothing. */
export const installedPaths = (/** @type {any} */ settings) => [...new Set(commandsIn(settings).map(parseCommand).flatMap((p) => (p ? [p.node, p.self] : [])))];

/** The user's own status line inside a chained one, or null. */
function chainedLine(/** @type {any} */ command) {
  const m = isOurs(command) && command.match(/ --chain=('(?:[^']|'\\'')*')\s+(?:--|#\s*)sparelimit-managed\s*$/);
  return m ? m[1].slice(1, -1).replaceAll("'\\''", "'") : null;
}

/** True when settings still hold a command from before the marker became an argument. */
export const hasCommentMarker = (/** @type {any} */ settings = {}) => commandsIn(settings).some((c) => COMMENT_MARK.test(c));

/** The name of the first setting whose place we need but that holds something we do not understand, or null. Writing there would lose it. */
export function unexpectedSetting(/** @type {any} */ settings) {
  if (settings.hooks == null) return null;
  if (!isObject(settings.hooks)) return "hooks";
  const event = ["UserPromptSubmit", "PreToolUse", "PostToolUse", "PostToolUseFailure"].find((e) => settings.hooks[e] != null && !Array.isArray(settings.hooks[e]));
  return event ? `hooks.${event}` : null;
}

/**
 * @param {any} [existing]
 * @param {{ sparelimitCmd?: string, nodeBin?: string, self?: string, platform?: NodeJS.Platform, chainExisting?: boolean, postHooks?: boolean }} [opts] pass `nodeBin` and `self` (the two paths) to have the command built and quoted here; `sparelimitCmd` is used as it is
 */
export function buildSettingsPatch(existing = {}, { sparelimitCmd, nodeBin, self, platform = process.platform, chainExisting = false, postHooks = false } = {}) {
  const cmd = nodeBin && self ? sparelimitCommand(nodeBin, self, platform) : String(sparelimitCmd);
  /** The command with its start pointing to this copy of Sparelimit: the folder may have moved, or its path may not have been quoted. */
  const fix = (/** @type {string} */ c) => {
    const p = nodeBin && self ? parseCommand(c) : null;
    return p ? `${p.vars}${cmd} ${p.rest}` : c;
  };
  const settings = JSON.parse(JSON.stringify(existing));
  const notes = [];

  const sl = existing.statusLine;
  const ours = isOurs(sl?.command) && sl.command.includes("statusline");
  if (ours && sl.command.includes("--chain=")) {
    settings.statusLine.command = fix(sl.command.replace(COMMENT_MARK, ` ${FLAG}`));
    notes.push("status line already managed by sparelimit (your chained line is kept)");
  } else if (!sl || ours) {
    settings.statusLine = { type: "command", command: `${cmd} statusline ${FLAG}` };
    notes.push(ours ? "status line already managed by sparelimit (refreshed)" : "status line installed");
  } else if (chainExisting && sl.type === "command" && sl.command) {
    settings.statusLine = { ...sl, command: `${cmd} statusline --chain=${quote(sl.command)} ${FLAG}` };
    notes.push("existing status line kept and chained");
  } else {
    notes.push("SKIPPED status line: you already have one. Re-run with --chain-existing to keep it and add the collector.");
  }

  settings.hooks ||= {};
  let upgraded = 0;
  let repaired = 0;
  let moved = 0;
  let doubles = 0;
  const emptied = new Set();
  for (const [event, list] of Object.entries(settings.hooks)) {
    if (!Array.isArray(list)) continue;
    const seen = new Set();
    for (const g of list) {
      if (!Array.isArray(g?.hooks)) continue;
      const before = g.hooks.length;
      g.hooks = g.hooks.filter((/** @type {any} */ h) => {
        if (!isOurs(h?.command)) return true;
        if (COMMENT_MARK.test(h.command)) {
          h.command = h.command.replace(COMMENT_MARK, ` ${FLAG}`);
          upgraded += 1;
        }
        const fixed = fix(h.command);
        if (fixed !== h.command) {
          if (parseCommand(h.command)?.self === self) repaired += 1;
          else moved += 1;
          h.command = fixed;
        }
        // The same command twice would count every call twice, and stop the agent at half the limit.
        const key = `${g.matcher || "*"} ${h.command}`;
        if (seen.has(key)) {
          doubles += 1;
          return false;
        }
        seen.add(key);
        return true;
      });
      if (before && !g.hooks.length) emptied.add(g);
    }
    settings.hooks[event] = list.filter((g) => !emptied.has(g));
  }
  const many = (/** @type {number} */ n) => `${n} hook command${n > 1 ? "s" : ""}`;
  if (upgraded) notes.push(`${many(upgraded)} upgraded: with some agents (seen with Grok's), the old form let the shell run parts of a tool call`);
  if (repaired) notes.push(`${many(repaired)} repaired: a path in the old form was not quoted, or node has moved, so the shell could not start Sparelimit`);
  if (moved) notes.push(`${many(moved)} pointed to this copy of Sparelimit (${self})`);
  if (doubles) notes.push(`${many(doubles)} removed: installed twice, so every call was counted twice`);
  // The post-tool hooks (failing-repeat detection, output trimming) cost one more process per tool call, so they are opt-in.
  /** @type {string[][]} */
  const events = [["UserPromptSubmit", "userpromptsubmit"], ["PreToolUse", "pretooluse"], ...(postHooks ? [["PostToolUse", "posttooluse"], ["PostToolUseFailure", "posttoolusefailure"]] : [])];
  for (const [event, arg] of events) {
    const list = (settings.hooks[event] ||= []);
    const has = list.some((/** @type {any} */ g) => asList(g?.hooks).some((h) => isOurs(h?.command)));
    if (!has) {
      list.push({ matcher: "*", hooks: [{ type: "command", command: `${cmd} hook ${arg} ${FLAG}`, timeout: 5 }] });
      notes.push(`${event} hook installed`);
    } else notes.push(`${event} hook already installed`);
  }
  return { settings, notes };
}

/** Remove everything sparelimit installed, and nothing else: a chained status line goes back to the user's own, and their hooks stay, also inside a group with ours. */
export function removeSparelimit(existing = {}) {
  const s = JSON.parse(JSON.stringify(existing));
  if (isOurs(s.statusLine?.command)) {
    const own = chainedLine(s.statusLine.command);
    if (own) s.statusLine.command = own;
    else delete s.statusLine;
  }
  if (!isObject(s.hooks)) return s;
  let removed = false;
  for (const [ev, list] of Object.entries(s.hooks)) {
    if (!Array.isArray(list) || !list.some((g) => asList(g?.hooks).some((h) => isOurs(h?.command)))) continue;
    removed = true;
    s.hooks[ev] = list.flatMap((g) => {
      const hooks = asList(g?.hooks);
      const kept = hooks.filter((h) => !isOurs(h?.command));
      return kept.length === hooks.length ? [g] : kept.length ? [{ ...g, hooks: kept }] : [];
    });
    if (!s.hooks[ev].length) delete s.hooks[ev];
  }
  if (removed && !Object.keys(s.hooks).length) delete s.hooks;
  return s;
}
