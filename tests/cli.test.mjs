import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ROOT, fixture, tempSparelimitHome } from "./helpers.mjs";

const home = tempSparelimitHome();
const run = (args, input = "", env = {}) => spawnSync(process.execPath, [path.join(ROOT, "sparelimit.mjs"), ...args], { input, encoding: "utf8", env: { ...process.env, SPARELIMIT_HOME: home, ...env } });

test("importing the module prints nothing and does not run the CLI", async () => {
  const r = spawnSync(process.execPath, ["-e", `import("${path.join(ROOT, "sparelimit.mjs").replace(/\\/g, "/")}").then(()=>process.exit(0))`], { encoding: "utf8" });
  assert.equal(r.stdout, "");
  assert.equal(r.status, 0);
});

test("status --json honors an explicit transcript path", () => {
  const r = run(["status", "--json", fixture("claude-code-session.jsonl")]);
  const j = JSON.parse(r.stdout);
  assert.equal(j.accumulated_cost_usd > 0, true);
  assert.equal(j.confidence, "derived");
  assert.equal(j.dedup_unique_responses, 3);
});

test("a missing explicit path fails loudly", () => {
  const r = run(["status", "--json", "/definitely/not/here.jsonl"]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /not found/i);
});

test("statusline reads stdin and prints one line", () => {
  const r = run(["statusline"], fs.readFileSync(fixture("statusline.json"), "utf8"));
  assert.equal(r.status, 0);
  assert.match(r.stdout.trim(), /^ctx 60% · \$3\.21/);
});

test("hook exits 2 (blocks) when the snapshot says the window is full", () => {
  run(["statusline"], fs.readFileSync(fixture("statusline.json"), "utf8").replace('"used_percentage": 60', '"used_percentage": 97'));
  const sid = JSON.parse(fs.readFileSync(fixture("statusline.json"), "utf8")).session_id;
  const r = run(["hook", "pretooluse"], JSON.stringify({ session_id: sid, tool_name: "Bash", tool_input: { command: "ls" } }));
  assert.equal(r.status, 2);
  assert.match(r.stderr, /blocked/);
});

test("allow writes an override and downgrades the next block", () => {
  const sid = JSON.parse(fs.readFileSync(fixture("statusline.json"), "utf8")).session_id;
  assert.equal(run(["allow", "5"]).status, 0);
  const r = run(["hook", "pretooluse"], JSON.stringify({ session_id: sid, tool_name: "Read", tool_input: { file_path: "/x" } }));
  assert.equal(r.status, 0);
});

test("init is a dry run unless --apply is given, and never touches an unrelated HOME", () => {
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "sparelimit-fakehome-"));
  const r = run(["init"], "", { HOME: fakeHome });
  assert.match(r.stdout, /Dry run/);
  assert.equal(fs.existsSync(path.join(fakeHome, ".claude", "settings.json")), false);
  const applied = run(["init", "--apply"], "", { HOME: fakeHome });
  assert.match(applied.stdout, /Wrote/);
  const settings = JSON.parse(fs.readFileSync(path.join(fakeHome, ".claude", "settings.json"), "utf8"));
  assert.ok(settings.hooks.PreToolUse && settings.statusLine);
  assert.match(run(["init", "--uninstall"], "", { HOME: fakeHome }).stdout, /Removed/);
  fs.rmSync(fakeHome, { recursive: true, force: true });
});

test("sparelimit help leads with five commands, help all lists every group, and a mistyped command says so and exits 1", () => {
  const run = (/** @type {string[]} */ ...args) => spawnSync(process.execPath, [path.join(ROOT, "sparelimit.mjs"), ...args], { encoding: "utf8", env: { ...process.env, NO_COLOR: "1" } });
  const short = run("help");
  assert.equal(short.status, 0);
  assert.match(short.stdout, /Start here/);
  assert.equal(short.stdout.split("\n").filter((l) => l.startsWith("  sparelimit ")).length, 5);
  assert.match(run("--help").stdout, /Start here/);
  assert.match(run("help", "all").stdout, /Check the proof\n.*ledger/);
  const typo = run("replya");
  assert.equal(typo.status, 1);
  assert.match(typo.stderr, /no command called "replya"/);
});

test("sparelimit act is the same as sparelimit reset: one short word to act on an alert", () => {
  const r = spawnSync(process.execPath, [path.join(ROOT, "sparelimit.mjs"), "act"], { encoding: "utf8", env: { ...process.env, HOME: fs.mkdtempSync(path.join(os.tmpdir(), "sparelimit-home-")), SPARELIMIT_HOME: fs.mkdtempSync(path.join(os.tmpdir(), "sparelimit-st-")) } });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /No active agent transcript found/, "it runs the reset path, not 'no command called act'");
});

test("doctor reports hook calls that arrived empty, and init --apply starts the count again", () => {
  const h = fs.mkdtempSync(path.join(os.tmpdir(), "sparelimit-empty-"));
  const env = { HOME: h, USERPROFILE: h, SPARELIMIT_HOME: path.join(h, "state") };
  assert.doesNotMatch(run(["doctor"], "", env).stdout, /arrived empty/);
  assert.equal(run(["hook", "pretooluse"], "", env).status, 0);
  assert.equal(run(["hook", "pretooluse"], "{ not json", env).status, 0);
  assert.match(run(["doctor"], "", env).stdout, /✘ 2 hook calls arrived empty/);
  assert.equal(run(["init", "--apply"], "", env).status, 0);
  assert.doesNotMatch(run(["doctor"], "", env).stdout, /arrived empty/);
  fs.rmSync(h, { recursive: true, force: true });
});

// End to end, the way Grok's agent does it: the real `init --apply` writes the settings, the commands are read back from that file, and a shell runs
// them with the payload appended as a heredoc. The real sparelimit.mjs is at the other end, so a call that goes wrong anywhere on the way shows here.
test("the installed commands work through a real shell: the real hook reads the heredoc payload, and the shell runs none of it", { skip: process.platform === "win32" }, () => {
  const h = fs.mkdtempSync(path.join(os.tmpdir(), "sparelimit-e2e-"));
  const env = { ...process.env, HOME: h, SPARELIMIT_HOME: path.join(h, "state") };
  assert.equal(run(["init", "--apply"], "", env).status, 0);
  const settings = JSON.parse(fs.readFileSync(path.join(h, ".claude", "settings.json"), "utf8"));
  const ran = path.join(h, "ran");
  const text = `\`touch ${ran}\` $(touch ${ran})`;
  const shells = ["/bin/sh", "/bin/bash", "/bin/zsh"].filter((s) => fs.existsSync(s));
  assert.ok(shells.length > 0);
  for (const shell of shells) {
    const session_id = `e2e-${path.basename(shell)}`;
    const send = (/** @type {string} */ command, /** @type {any} */ payload) => spawnSync(shell, ["-c", `${command} <<'EOF'\n${JSON.stringify({ session_id, cwd: h, ...payload })}\nEOF`], { encoding: "utf8", env });

    const pre = settings.hooks.PreToolUse[0].hooks[0].command;
    const call = { tool_name: "Write", tool_input: { file_path: "/x", content: text } };
    for (let i = 1; i <= 7; i++) assert.equal(send(pre, call).status, 0, `${shell}: call ${i} is allowed`);
    const blocked = send(pre, call);
    assert.equal(blocked.status, 2, `${shell}: ${blocked.stderr}`);
    assert.match(blocked.stderr, /Write was called 8 times in a row/, "the block names the real tool, so the hook read the payload");
    assert.equal(send(pre, { tool_name: "Read", tool_input: { file_path: text } }).status, 0, `${shell}: a different call is allowed again`);

    const prompt = send(settings.hooks.UserPromptSubmit[0].hooks[0].command, { prompt: text });
    assert.equal(prompt.status, 0, prompt.stderr);
    const line = send(settings.statusLine.command, { context_window: { used_percentage: 61 }, note: text });
    assert.equal(line.status, 0, line.stderr);
    assert.match(line.stdout, /ctx 61%/, `${shell}: the status line read its payload`);
  }
  assert.equal(fs.existsSync(ran), false, "nothing in a payload was executed");
  assert.equal(fs.existsSync(path.join(h, "state", "empty-calls.json")), false, "no call arrived empty");
  fs.rmSync(h, { recursive: true, force: true });
});

test("the installed commands work when the node and Sparelimit folders have a space and a quote, and init repairs commands written before that worked", { skip: process.platform === "win32" }, () => {
  const h = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "sparelimit-space-")));
  const app = path.join(h, "Alt's apps", "spare limit");
  for (const f of ["sparelimit.mjs", "package.json", "src", "data"]) fs.cpSync(path.join(ROOT, f), path.join(app, f), { recursive: true });
  const bin = path.join(h, "my node's bin");
  fs.mkdirSync(bin);
  fs.symlinkSync(process.execPath, path.join(bin, "node"));
  const env = { ...process.env, HOME: h, SPARELIMIT_HOME: path.join(h, "state"), PATH: `${bin}${path.delimiter}${process.env.PATH}` };
  const self = path.join(app, "sparelimit.mjs");
  const file = path.join(h, ".claude", "settings.json");
  const init = () => assert.equal(spawnSync(process.execPath, [self, "init", "--apply"], { encoding: "utf8", env }).status, 0);
  const check = (/** @type {string} */ when) => {
    const s = JSON.parse(fs.readFileSync(file, "utf8"));
    assert.equal(s.hooks.PreToolUse.length, 1, `${when}: installed once`);
    const sh = (/** @type {string} */ command, /** @type {any} */ payload) => spawnSync("sh", ["-c", command], { input: JSON.stringify({ session_id: "space", ...payload }), encoding: "utf8", env });
    for (const group of [s.hooks.PreToolUse, s.hooks.UserPromptSubmit]) {
      assert.ok(group[0].hooks[0].command.includes("my node"), "the test really covers a node path with a space");
      const r = sh(group[0].hooks[0].command, { tool_name: "Read", tool_input: { when } });
      assert.equal(r.status, 0, `${when}: ${r.stderr}`);
    }
    assert.match(sh(s.statusLine.command, { context_window: { used_percentage: 61 } }).stdout, /ctx 61%/, `${when}: status line`);
  };

  init();
  check("fresh install");
  const raw = `${path.join(bin, "node")} ${self}`;
  const old = (/** @type {string} */ arg) => [{ matcher: "*", hooks: [{ type: "command", command: `${raw} hook ${arg} --sparelimit-managed`, timeout: 5 }] }];
  fs.writeFileSync(file, JSON.stringify({ statusLine: { type: "command", command: `${raw} statusline --sparelimit-managed` }, hooks: { PreToolUse: old("pretooluse"), UserPromptSubmit: old("userpromptsubmit") } }));
  init();
  check("repaired");
  assert.equal(fs.existsSync(path.join(h, "state", "empty-calls.json")), false);
  fs.rmSync(h, { recursive: true, force: true });
});
