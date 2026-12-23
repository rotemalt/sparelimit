import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildSettingsPatch, hasCommentMarker, installedPaths, removeSparelimit, shellWord } from "../src/init.mjs";

const cmd = "/usr/bin/node /opt/sparelimit/sparelimit.mjs";

test("fresh settings get the status line and both hooks", () => {
  const { settings } = buildSettingsPatch({}, { sparelimitCmd: cmd });
  assert.match(settings.statusLine.command, /statusline/);
  assert.equal(settings.hooks.PreToolUse.length, 1);
  assert.equal(settings.hooks.UserPromptSubmit.length, 1);
});

test("an existing status line is never overwritten", () => {
  const existing = { statusLine: { type: "command", command: "my-line.sh" } };
  const { settings, notes } = buildSettingsPatch(existing, { sparelimitCmd: cmd });
  assert.equal(settings.statusLine.command, "my-line.sh");
  assert.ok(notes.some((n) => n.startsWith("SKIPPED status line")));
});

test("--chain-existing keeps the user's line (quotes included) and adds the collector", () => {
  const existing = { statusLine: { type: "command", command: "echo 'it''s'" } };
  const { settings } = buildSettingsPatch(existing, { sparelimitCmd: cmd, chainExisting: true });
  assert.match(settings.statusLine.command, /--chain=/);
  assert.ok(settings.statusLine.command.includes("it"));
});

test("other hooks are preserved and ours are not duplicated on re-run", () => {
  const existing = { hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "other.sh" }] }] }, model: "x" };
  const once = buildSettingsPatch(existing, { sparelimitCmd: cmd }).settings;
  const twice = buildSettingsPatch(once, { sparelimitCmd: cmd }).settings;
  assert.equal(twice.hooks.PreToolUse.length, 2);
  assert.equal(twice.hooks.PreToolUse[0].hooks[0].command, "other.sh");
  assert.equal(twice.model, "x");
});

test("uninstall restores the original shape", () => {
  const existing = { model: "x", hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "other.sh" }] }] } };
  const installed = buildSettingsPatch(existing, { sparelimitCmd: cmd }).settings;
  assert.deepEqual(removeSparelimit(installed), existing);
  assert.deepEqual(removeSparelimit(buildSettingsPatch({}, { sparelimitCmd: cmd }).settings), {});
});

test("pure: the input object is not mutated", () => {
  const existing = { hooks: {} };
  buildSettingsPatch(existing, { sparelimitCmd: cmd });
  assert.deepEqual(existing, { hooks: {} });
});

const OLD = "# sparelimit-managed";
const oldHook = (/** @type {string} */ arg) => ({ matcher: "*", hooks: [{ type: "command", command: `${cmd} hook ${arg} ${OLD}`, timeout: 5 }] });

test("no installed command contains a shell comment", () => {
  const { settings } = buildSettingsPatch({}, { sparelimitCmd: cmd, postHooks: true });
  const chained = buildSettingsPatch({ statusLine: { type: "command", command: "x" } }, { sparelimitCmd: cmd, chainExisting: true }).settings;
  assert.doesNotMatch(JSON.stringify([settings, chained]), /#/);
  assert.equal(hasCommentMarker(settings), false);
});

test("re-running init upgrades old commands in place, post hooks and a chained status line included", () => {
  const existing = {
    statusLine: { type: "command", command: `${cmd} statusline --chain='my-line.sh # mine' ${OLD}` },
    hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "other.sh # keep" }] }, oldHook("pretooluse")], PostToolUse: [oldHook("posttooluse")] }
  };
  assert.equal(hasCommentMarker(existing), true);
  const { settings } = buildSettingsPatch(existing, { sparelimitCmd: cmd });
  assert.equal(hasCommentMarker(settings), false);
  assert.equal(settings.hooks.PreToolUse.length, 2);
  assert.equal(settings.hooks.PreToolUse[0].hooks[0].command, "other.sh # keep");
  assert.equal(settings.hooks.PreToolUse[1].hooks[0].command, `${cmd} hook pretooluse --sparelimit-managed`);
  assert.equal(settings.hooks.PostToolUse[0].hooks[0].command, `${cmd} hook posttooluse --sparelimit-managed`);
  assert.equal(settings.statusLine.command, `${cmd} statusline --chain='my-line.sh # mine' --sparelimit-managed`);
});

test("uninstall also removes commands in the old form", () => {
  assert.deepEqual(removeSparelimit({ statusLine: { type: "command", command: `${cmd} statusline ${OLD}` }, hooks: { PreToolUse: [oldHook("pretooluse")] } }), {});
});

test("a payload appended as a heredoc reaches the command and is never run by the shell", { skip: process.platform === "win32" }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sparelimit-heredoc-"));
  const echo = path.join(dir, "echo.mjs");
  fs.writeFileSync(echo, 'import fs from "node:fs"; process.stdout.write(fs.readFileSync(0, "utf8"));');
  const { settings } = buildSettingsPatch({}, { sparelimitCmd: `'${process.execPath}' '${echo}'` });
  const payload = JSON.stringify({ tool_name: "Write", tool_input: { content: `\`touch ${dir}/ran\` $(touch ${dir}/ran)` } });
  const r = spawnSync("sh", ["-c", `${settings.hooks.PreToolUse[0].hooks[0].command} <<'EOF'\n${payload}\nEOF`], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), payload);
  assert.equal(fs.existsSync(path.join(dir, "ran")), false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("a path is quoted only when the shell would act on it, and Windows paths get forward slashes", () => {
  assert.equal(shellWord("/opt/homebrew/bin/node", "darwin"), "/opt/homebrew/bin/node");
  assert.equal(shellWord("/Users/a b/x.mjs", "darwin"), "'/Users/a b/x.mjs'");
  assert.equal(shellWord("/a'b/$(x)", "darwin"), "'/a'\\''b/$(x)'");
  assert.equal(shellWord("C:\\Program Files\\nodejs\\node.exe", "win32"), "'C:/Program Files/nodejs/node.exe'");
  assert.equal(shellWord("C:\\tools\\sparelimit.mjs", "win32"), "C:/tools/sparelimit.mjs");
});

test("re-running init repairs unquoted paths, keeps a chained line, and leaves hooks that are not ours alone", () => {
  const nodeBin = "/usr/bin/node";
  const self = "/my apps/sparelimit.mjs";
  const theirs = { matcher: "*", hooks: [{ type: "command", command: `${nodeBin} ${self} hook mine` }] };
  const ours = { matcher: "*", hooks: [{ type: "command", command: `${nodeBin} ${self} hook pretooluse ${OLD}` }] };
  const existing = { statusLine: { type: "command", command: `${nodeBin} ${self} statusline --chain='a b.sh' --sparelimit-managed` }, hooks: { PreToolUse: [theirs, ours] } };
  const once = buildSettingsPatch(existing, { nodeBin, self, platform: "linux" }).settings;
  assert.deepEqual(once.hooks.PreToolUse[0], theirs);
  assert.equal(once.hooks.PreToolUse[1].hooks[0].command, `${nodeBin} '${self}' hook pretooluse --sparelimit-managed`);
  assert.equal(once.statusLine.command, `${nodeBin} '${self}' statusline --chain='a b.sh' --sparelimit-managed`);
  assert.deepEqual(buildSettingsPatch(once, { nodeBin, self, platform: "linux" }).settings, once, "a second run changes nothing");
});

test("a very long or odd command is read in no time, never by trying every combination", () => {
  const start = Date.now();
  for (const c of ["/a ", "A=1 ", "'", "\\'", "A='x' ", "' /", "--chain='\\'' "]) for (const n of [40, 5001]) installedPaths({ statusLine: { command: `${c.repeat(n)} --sparelimit-managed` } });
  removeSparelimit({ statusLine: { command: `x statusline --chain='${"'\\''".repeat(5000)}x --sparelimit-managed` } });
  assert.ok(Date.now() - start < 2000, `${Date.now() - start} ms`);
});
