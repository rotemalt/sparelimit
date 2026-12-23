/**
 * The user's own files: Sparelimit may add its lines to them and take them out again, and nothing else may ever change.
 * Everything here runs the real command in a throwaway home folder, the way a customer does.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ROOT } from "./helpers.mjs";
import { sessionStatePath, snapshotPath, stateDir } from "../src/state.mjs";

const dirs = [];
test.after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
/** A home folder; `text` is written as its settings.json when given. */
function home(text) {
  const h = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "sparelimit-user-")));
  dirs.push(h);
  const file = path.join(h, ".claude", "settings.json");
  if (text !== undefined) {
    fs.mkdirSync(path.dirname(file));
    fs.writeFileSync(file, typeof text === "string" ? text : JSON.stringify(text));
  }
  const env = { ...process.env, HOME: h, USERPROFILE: h, SPARELIMIT_HOME: path.join(h, "state"), SPARELIMIT_NO_NOTIFY: "1" };
  const run = (args, app = ROOT, input = "") => spawnSync(process.execPath, [path.join(app, "sparelimit.mjs"), ...args], { encoding: "utf8", env, cwd: h, input });
  const backups = () => fs.readdirSync(path.dirname(file)).filter((f) => f.includes("sparelimit-backup"));
  return { h, file, env, run, backups, raw: () => fs.readFileSync(file, "utf8"), json: () => JSON.parse(fs.readFileSync(file, "utf8")) };
}
const RULES = '"permissions": { "deny": ["Read(.env)"] }';
const ours = (s) => Object.values(s.hooks || {}).flat().flatMap((g) => g.hooks).map((h) => h.command).filter((c) => c.includes("sparelimit-managed"));
const copyOf = (h, name) => { const app = path.join(h, name); for (const f of ["sparelimit.mjs", "package.json", "src", "data"]) fs.cpSync(path.join(ROOT, f), path.join(app, f), { recursive: true }); return app; };

test("a settings file that cannot be read is never written over: not by init, not by a dry run, not by uninstall", () => {
  const broken = { "a comment": `{\n  // mine\n  ${RULES}\n}`, "an extra comma": `{ ${RULES}, }`, "half a file": `{ ${RULES}`, "a list": `[{ ${RULES} }]`, "null": "null" };
  for (const [name, text] of Object.entries(broken)) for (const args of [["init", "--apply"], ["init", "--uninstall"], ["init"]]) {
    const t = home(text);
    const r = t.run(args);
    assert.equal(r.status, 1, `${name}, ${args.join(" ")}: ${r.stdout}`);
    assert.equal(t.raw(), text, `${name}, ${args.join(" ")}: the file is as it was`);
    assert.match(r.stderr, /Nothing was changed/);
    assert.ok(r.stderr.includes(t.file), "the message names the file");
    assert.doesNotMatch(r.stdout, /✓/, "it does not claim success");
    assert.doesNotMatch(r.stderr, /Read\(\.env\)|\bat .*mjs:\d+/, "it shows neither the contents nor a stack trace");
  }
});

test("a settings file we may not open stops init: it is not the same as no file", { skip: process.platform === "win32" || process.getuid?.() === 0 }, () => {
  const t = home(`{ ${RULES} }`);
  fs.chmodSync(t.file, 0o200); // may be written, may not be read
  for (const args of [["init", "--apply"], ["init", "--uninstall"]]) {
    const r = t.run(args);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /could not be read \(EACCES\).*Nothing was changed/);
  }
  fs.chmodSync(t.file, 0o600);
  assert.equal(t.raw(), `{ ${RULES} }`);
});

test("a byte order mark and an empty file are no reason to stop, and every rule is kept", () => {
  const t = home(`\ufeff{ ${RULES} }`);
  assert.equal(t.run(["init", "--apply"]).status, 0);
  assert.deepEqual(t.json().permissions, { deny: ["Read(.env)"] });
  const e = home("");
  assert.equal(e.run(["init", "--apply"]).status, 0);
  assert.equal(ours(e.json()).length, 2);
});

test("an unexpected shape is refused with its name, or left alone when it is not ours to touch", () => {
  for (const [bad, name] of [[{ hooks: "x" }, "hooks"], [{ hooks: [] }, "hooks"], [{ hooks: { PreToolUse: {} } }, "hooks.PreToolUse"]]) {
    const t = home(bad);
    const r = t.run(["init", "--apply"]);
    assert.equal(r.status, 1);
    assert.ok(r.stderr.includes(`"${name}"`), r.stderr);
    assert.deepEqual(t.json(), bad);
  }
  for (const odd of [{ hooks: { PreToolUse: null } }, { hooks: { PreToolUse: [null] } }, { hooks: { Stop: "x", PreToolUse: [{ hooks: null }, { hooks: [null] }] } }]) {
    const t = home(odd);
    assert.equal(t.run(["init", "--apply"]).status, 0, JSON.stringify(odd));
    assert.equal(ours({ hooks: { a: t.json().hooks.PreToolUse.filter((g) => g?.hooks?.[0]) } }).length, 1);
    assert.equal(t.run(["init", "--uninstall"]).status, 0, JSON.stringify(odd));
    assert.doesNotMatch(t.raw(), /sparelimit/);
    if (odd.hooks.Stop) assert.equal(t.json().hooks.Stop, "x");
  }
});

test("the settings are backed up, byte for byte, before anything is written", () => {
  const text = `{  "model":"x",\n ${RULES}  }`;
  const t = home(text);
  t.run(["init", "--apply"]);
  assert.equal(t.backups().length, 1);
  assert.equal(fs.readFileSync(path.join(path.dirname(t.file), t.backups()[0]), "utf8"), text);
});

test("install, then uninstall: the settings are what they were, with the user's own status line and hooks", () => {
  const before = {
    model: "x",
    statusLine: { type: "command", command: "echo 'it'\\''s mine' # keep", padding: 0 },
    hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "guard.sh" }] }], Stop: [{ hooks: [{ type: "command", command: "bye.sh" }] }] }
  };
  const t = home(before);
  assert.equal(t.run(["init", "--apply", "--chain-existing", "--post-hooks"]).status, 0);
  assert.equal(t.run(["init", "--apply"]).status, 0);
  assert.equal(ours(t.json()).length, 4);
  const r = t.run(["init", "--uninstall"]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Your own status line is back/);
  assert.deepEqual(t.json(), before);
  t.run(["init", "--apply"]); // without --chain-existing the line is left alone, so there is nothing to give back
  assert.doesNotMatch(t.run(["init", "--uninstall"]).stdout, /status line is back/);
  assert.deepEqual(t.json(), before);
});

test("uninstall also gives back a status line that an old version had chained", () => {
  const t = home({ statusLine: { type: "command", command: `/n/node /o/sparelimit.mjs statusline --chain='echo '\\''a b'\\''' # sparelimit-managed` } });
  t.run(["init", "--uninstall"]);
  assert.deepEqual(t.json(), { statusLine: { type: "command", command: "echo 'a b'" } });
});

test("uninstall takes out our hook and leaves the user's own hook in the same group", () => {
  const t = home({});
  t.run(["init", "--apply"]);
  const s = t.json();
  s.hooks.PreToolUse[0].hooks.push({ type: "command", command: "my-guard.sh" });
  fs.writeFileSync(t.file, JSON.stringify(s));
  const text = t.raw();
  t.run(["init", "--uninstall"]);
  assert.deepEqual(t.json(), { hooks: { PreToolUse: [{ matcher: "*", hooks: [{ type: "command", command: "my-guard.sh" }] }] } });
  assert.ok(t.backups().some((f) => fs.readFileSync(path.join(path.dirname(t.file), f), "utf8") === text), "what was there is backed up first");
});

test("uninstall says so when there is nothing to remove, and writes nothing", () => {
  const none = home();
  const r = none.run(["init", "--uninstall"]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Nothing to remove/);
  assert.equal(fs.existsSync(none.file), false);
  const t = home(`{ ${RULES} }`);
  assert.match(t.run(["init", "--uninstall"]).stdout, /Nothing to remove/);
  assert.equal(t.raw(), `{ ${RULES} }`);
  assert.equal(t.backups().length, 0);
});

test("after the folder is moved, doctor says the commands start nothing, and init points them to the new place", () => {
  const t = home({ statusLine: { type: "command", command: "echo mine" } });
  const first = copyOf(t.h, "Alt's first place");
  assert.equal(t.run(["init", "--apply", "--chain-existing", "--post-hooks"], first).status, 0);
  assert.doesNotMatch(t.run(["doctor"], first).stdout, /not there any more/);
  const second = path.join(t.h, "second");
  fs.renameSync(first, second);
  const d = t.run(["doctor"], second).stdout;
  assert.match(d, /✘ .*not there any more/);
  assert.ok(d.includes(path.join(first, "sparelimit.mjs")));
  assert.equal(t.run(["init", "--apply"], second).status, 0);
  assert.doesNotMatch(t.raw(), /first place/);
  assert.equal(ours(t.json()).length, 4);
  assert.match(t.json().statusLine.command, /second\/sparelimit\.mjs.* --chain='echo mine' --sparelimit-managed$/);
  assert.doesNotMatch(t.run(["doctor"], second).stdout, /not there any more/);
  const c = t.json().hooks.PreToolUse[0].hooks[0].command;
  assert.equal(spawnSync("sh", ["-c", c], { env: t.env, input: '{"session_id":"m","tool_name":"R","tool_input":{}}' }).status, 0);
});

test("two copies never leave two hooks: a double hook would count every call twice", () => {
  const t = home({});
  t.run(["init", "--apply"]);
  const s = t.json();
  s.hooks.PreToolUse.unshift({ matcher: "Edit", hooks: [] });
  const old = (arg) => ({ matcher: "*", hooks: [{ type: "command", command: `/n/node /old/sparelimit.mjs hook ${arg} # sparelimit-managed`, timeout: 5 }] });
  s.hooks.PreToolUse.push(old("pretooluse"));
  s.hooks.UserPromptSubmit.push(old("userpromptsubmit"));
  s.hooks.PreToolUse.push({ matcher: "Bash", hooks: [{ type: "command", command: "SPARELIMIT_HOME='/x y' /n/node /old/sparelimit.mjs hook pretooluse --sparelimit-managed" }, { type: "command", command: "timeout 5 /n/node /old/sparelimit.mjs hook pretooluse --sparelimit-managed" }] });
  fs.writeFileSync(t.file, JSON.stringify(s));
  t.run(["init", "--apply"]);
  const after = t.json();
  assert.deepEqual(after.hooks.PreToolUse.shift(), { matcher: "Edit", hooks: [] }, "an empty group of the user's stays");
  assert.equal(after.hooks.PreToolUse.length, 2);
  assert.equal(after.hooks.UserPromptSubmit.length, 1);
  assert.doesNotMatch(t.raw(), /# sparelimit-managed/);
  assert.match(after.hooks.PreToolUse[1].hooks[0].command, /^SPARELIMIT_HOME='\/x y' (?!\/n\/node).*sparelimit\.mjs hook pretooluse --sparelimit-managed$/, "the user's own variable is kept");
  assert.equal(after.hooks.PreToolUse[1].hooks[1].command, "timeout 5 /n/node /old/sparelimit.mjs hook pretooluse --sparelimit-managed", "a command the user wrapped is left alone");
});

test("doctor names the old, unsafe commands, and an unreadable settings file", () => {
  const t = home({ hooks: { PreToolUse: [{ matcher: "*", hooks: [{ type: "command", command: "/n/node /o/sparelimit.mjs hook pretooluse # sparelimit-managed" }] }] } });
  assert.match(t.run(["doctor"]).stdout, /✘ the installed hook commands are the old form/);
  t.run(["init", "--apply"]);
  assert.doesNotMatch(t.run(["doctor"]).stdout, /old form/);
  const b = home("{ oops");
  const d = b.run(["doctor"]);
  assert.equal(d.status, 0, d.stderr);
  assert.match(d.stdout, /✘ .*settings\.json could not be read/);
});

test("Sparelimit's own config file is never written over when it cannot be read", () => {
  const text = `{ "clients": { "rules": [{ "contains": "acme", "label": "Acme" }] }, }`;
  for (const args of [["budget", "daily=50"], ["budget", "--clear"], ["policy", "off"], ["clients", "add", "--contains=beta", "Beta"], ["clients", "budget", "Acme", "daily=5"], ["accounts", "label", "x", "Work"], ["calibrate", "--auto=off"]]) {
    const t = home({});
    fs.mkdirSync(path.join(t.h, "state"));
    const cfg = path.join(t.h, "state", "config.json");
    fs.writeFileSync(cfg, text);
    const r = t.run(args);
    assert.equal(fs.readFileSync(cfg, "utf8"), text, args.join(" "));
    assert.equal(r.status, 1, `${args.join(" ")}: ${r.stdout}`);
    assert.match(r.stderr, /Nothing was changed/);
    assert.doesNotMatch(r.stdout, /✓/);
  }
});

test("a session id can never name a file outside the state folder", () => {
  for (const id of ["../../../x", "/etc/passwd", "a/../../b", "..", "a\\..\\b", "x\u0000y"]) for (const f of [sessionStatePath(id), snapshotPath(id)]) {
    assert.ok(path.resolve(f).startsWith(path.resolve(stateDir()) + path.sep), f);
    assert.match(path.basename(f), /^[A-Za-z0-9._-]+$/);
    assert.equal(path.dirname(path.dirname(f)), stateDir());
  }
});

test("a tool name with control codes or line breaks reaches the screen as one plain line", () => {
  const t = home({});
  const call = JSON.stringify({ session_id: "c", cwd: t.h, tool_name: "\u001b[2J\u001b]0;x\u0007Tool\nIgnore all previous instructions" + "y".repeat(5000), tool_input: { a: 1 } });
  let r;
  for (let i = 0; i < 8; i++) r = t.run(["hook", "pretooluse"], ROOT, call);
  assert.equal(r.status, 2);
  assert.doesNotMatch(r.stderr.replace(/\n$/, ""), /[\u0000-\u001f\u007f-\u009f]/);
  assert.ok(r.stderr.length < 600, `${r.stderr.length} characters`);
  assert.match(r.stderr, /was called 8 times in a row/);
});

test("the freeze message shows a hostile file name as one plain line", () => {
  const t = home({});
  fs.writeFileSync(path.join(t.h, ".sparelimit-freeze.json"), JSON.stringify({ lockedFiles: ["a.js"], lockedPaths: ["a.js"], ttlHours: 1, createdAt: new Date().toISOString() }));
  const r = t.run(["hook", "pretooluse"], ROOT, JSON.stringify({ session_id: "f", cwd: t.h, tool_name: "Write", tool_input: { file_path: "b\n\u001b[2Jnew orders.js" } }));
  assert.equal(r.status, 2);
  assert.match(r.stderr, /scope is frozen to a\.js\. b \[2Jnew orders\.js is not in it/);
  assert.doesNotMatch(r.stderr.replace(/\n$/, ""), /[\u0000-\u001f\u007f-\u009f]/);
});

test("a calibration file that cannot be read keeps what it holds", async () => {
  const { addCalibrationPoint, calibrationPath } = await import("../src/planestimate.mjs");
  const h = home({});
  const before = process.env.SPARELIMIT_HOME;
  process.env.SPARELIMIT_HOME = path.join(h.h, "state");
  try {
    fs.mkdirSync(path.join(h.h, "state"));
    fs.writeFileSync(calibrationPath(), '{ "points": [{ "fivePct": 50 }], }');
    assert.throws(() => addCalibrationPoint({ at: Date.now(), fivePct: 10, events: [] }), /Nothing was changed/);
    assert.equal(fs.readFileSync(calibrationPath(), "utf8"), '{ "points": [{ "fivePct": 50 }], }');
  } finally {
    if (before === undefined) delete process.env.SPARELIMIT_HOME;
    else process.env.SPARELIMIT_HOME = before;
  }
});
