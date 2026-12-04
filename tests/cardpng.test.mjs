import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { ROOT } from "./helpers.mjs";
import { browserArgs, browserCandidates, findBrowser, renderPng } from "../src/cardpng.mjs";

/** The picture a card is posted as: drawn by a browser that is already on the machine, found in fixed places, never required, never able to break the command. */

const PNG_HEAD = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "sparelimit-cardpng-"));

test("browsers are looked for in fixed places only, per platform", () => {
  assert.ok(browserCandidates("darwin", {}).every((p) => p.startsWith("/Applications/")));
  assert.ok(browserCandidates("win32", { PROGRAMFILES: "C:\\Program Files" }).some((p) => /chrome\.exe$/.test(p)));
  const linux = browserCandidates("linux", { PATH: ["/usr/bin", "/opt/bin"].join(path.delimiter) });
  assert.ok(linux.includes(path.join("/usr/bin", "chromium")) && linux.includes(path.join("/opt/bin", "google-chrome")));
  assert.deepEqual(browserCandidates("linux", {}), [], "no PATH, no candidates");
});

test("findBrowser returns the first candidate that exists, or null", () => {
  const first = browserCandidates("darwin", {})[0];
  const second = browserCandidates("darwin", {})[1];
  assert.equal(findBrowser({ platform: "darwin", env: {}, exists: (p) => p === second }), second);
  assert.equal(findBrowser({ platform: "darwin", env: {}, exists: (p) => p === first || p === second }), first);
  assert.equal(findBrowser({ platform: "darwin", env: {}, exists: () => false }), null);
});

test("the browser gets a fixed command line: no shell, background network off, a throwaway profile, only the card's own file", () => {
  const args = browserArgs("/x/y z/card.svg", "/x/y z/card.png", "/tmp/prof");
  for (const flag of ["--headless=new", "--disable-background-networking", "--disable-component-update", "--disable-sync", "--use-mock-keychain", "--password-store=basic", "--window-size=1200,630", "--force-device-scale-factor=2", "--user-data-dir=/tmp/prof", "--screenshot=/x/y z/card.png"]) assert.ok(args.includes(flag), flag);
  assert.equal(args[args.length - 1], "file:///x/y%20z/card.svg", "the card is given as a file address, escaped");
  assert.ok(args.every((a) => typeof a === "string"));
});

test("renderPng: no browser means no picture and no error", () => {
  const dir = tmp();
  assert.deepEqual(renderPng({ svgPath: path.join(dir, "c.svg"), pngPath: path.join(dir, "c.png"), browser: null }), { ok: false, reason: "no-browser" });
});

test("renderPng: a browser that writes a PNG is a success, and the throwaway profile is removed", () => {
  const dir = tmp();
  const png = path.join(dir, "c.png");
  let profile = "";
  const run = /** @type {any} */ ((/** @type {string} */ cmd, /** @type {string[]} */ args, /** @type {any} */ opts) => {
    assert.equal(cmd, "/fake/browser");
    assert.equal(opts.shell, undefined, "no shell");
    assert.equal(opts.timeout, 30000);
    profile = args.find((a) => a.startsWith("--user-data-dir=")).slice(16);
    assert.ok(fs.existsSync(profile));
    fs.writeFileSync(png, Buffer.concat([PNG_HEAD, Buffer.from("data")]));
    return { status: 0 };
  });
  assert.deepEqual(renderPng({ svgPath: path.join(dir, "c.svg"), pngPath: png, browser: "/fake/browser", run }), { ok: true });
  assert.equal(fs.existsSync(profile), false, "the profile is gone");
});

test("renderPng: a failing browser, a crash, or a file that is not a PNG is reported, never thrown, and leaves no stale picture", () => {
  const dir = tmp();
  const png = path.join(dir, "c.png");
  fs.writeFileSync(png, "an older picture");
  const failing = /** @type {any} */ (() => ({ status: 1 }));
  assert.deepEqual(renderPng({ svgPath: "x.svg", pngPath: png, browser: "/fake", run: failing }), { ok: false, reason: "browser-failed" });
  assert.equal(fs.existsSync(png), false, "the older picture was removed before the run");
  const crashing = /** @type {any} */ (() => { throw new Error("boom"); });
  assert.deepEqual(renderPng({ svgPath: "x.svg", pngPath: png, browser: "/fake", run: crashing }), { ok: false, reason: "browser-failed" });
  const garbage = /** @type {any} */ (() => { fs.writeFileSync(png, "not a png at all"); return { status: 0 }; });
  assert.deepEqual(renderPng({ svgPath: "x.svg", pngPath: png, browser: "/fake", run: garbage }), { ok: false, reason: "browser-failed" });
  const timedOut = /** @type {any} */ (() => ({ status: null, error: new Error("ETIMEDOUT") }));
  assert.deepEqual(renderPng({ svgPath: "x.svg", pngPath: png, browser: "/fake", run: timedOut }), { ok: false, reason: "browser-failed" });
});

test("sparelimit card --no-png writes the image and the page and no picture, and removes an older picture", () => {
  const h = tmp();
  const proj = path.join(h, ".claude", "projects", "-Users-dana-secretproject");
  fs.mkdirSync(proj, { recursive: true });
  fs.copyFileSync(path.join(ROOT, "tests", "fixtures", "claude-code-session.jsonl"), path.join(proj, "55555555-5555-5555-5555-555555555555.jsonl"));
  const out = path.join(h, "out");
  fs.mkdirSync(out);
  fs.writeFileSync(path.join(out, "sparelimit-card.png"), "older");
  const r = spawnSync(process.execPath, [path.join(ROOT, "sparelimit.mjs"), "card", "--no-png", `--out=${out}`], { encoding: "utf8", timeout: 60000, cwd: h, env: { ...process.env, HOME: h, USERPROFILE: h, SPARELIMIT_HOME: path.join(h, ".sparelimit") } });
  assert.equal(r.status, 0, r.stderr.slice(0, 300));
  assert.deepEqual(fs.readdirSync(out).sort(), ["sparelimit-card.html", "sparelimit-card.svg"]);
  assert.doesNotMatch(r.stdout, /No picture \(PNG\)/, "asking for no picture is not a failure to explain");
});

test("with a browser on the machine, sparelimit card writes a real 2400 x 1260 PNG (opt in with SPARELIMIT_TEST_BROWSER=1: a real browser makes the timing depend on the machine)", { skip: process.env.SPARELIMIT_TEST_BROWSER !== "1" || !findBrowser() }, () => {
  const h = tmp();
  const proj = path.join(h, ".claude", "projects", "-Users-dana-secretproject");
  fs.mkdirSync(proj, { recursive: true });
  fs.copyFileSync(path.join(ROOT, "tests", "fixtures", "claude-code-session.jsonl"), path.join(proj, "66666666-6666-6666-6666-666666666666.jsonl"));
  const out = path.join(h, "out");
  const r = spawnSync(process.execPath, [path.join(ROOT, "sparelimit.mjs"), "card", `--out=${out}`], { encoding: "utf8", timeout: 90000, cwd: h, env: { ...process.env, HOME: h, USERPROFILE: h, SPARELIMIT_HOME: path.join(h, ".sparelimit") } });
  assert.equal(r.status, 0, r.stderr.slice(0, 300));
  const bytes = fs.readFileSync(path.join(out, "sparelimit-card.png"));
  assert.ok(bytes.subarray(0, 8).equals(PNG_HEAD));
  assert.equal(bytes.readUInt32BE(16), 2400);
  assert.equal(bytes.readUInt32BE(20), 1260);
});
