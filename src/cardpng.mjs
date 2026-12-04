/**
 * The picture a card is posted as. Social sites do not take an SVG, so `sparelimit card` also writes a PNG, drawn by a browser that is already on
 * the machine (Chrome, Edge or Chromium) in headless mode from the local SVG file. Nothing is downloaded and nothing is installed. The browser is
 * started with its background network features off and a throwaway profile, and is given nothing but the path of the card. If no browser is found,
 * or it fails, the card still has its SVG and page, and the command says how to get a picture by hand. It never throws.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const LINUX_NAMES = ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge", "microsoft-edge-stable"];

/** Fixed places a Chromium-based browser lives. No path comes from the card or from the user's input. @param {string} platform @param {NodeJS.ProcessEnv} env */
export function browserCandidates(platform = process.platform, env = process.env) {
  if (platform === "darwin") {
    return [
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
      "/Applications/Chromium.app/Contents/MacOS/Chromium"
    ];
  }
  if (platform === "win32") {
    const roots = [env["PROGRAMFILES"], env["PROGRAMFILES(X86)"], env["LOCALAPPDATA"]].filter(Boolean);
    return roots.flatMap((r) => [
      path.join(/** @type {string} */ (r), "Google", "Chrome", "Application", "chrome.exe"),
      path.join(/** @type {string} */ (r), "Microsoft", "Edge", "Application", "msedge.exe")
    ]);
  }
  const dirs = (env.PATH || "").split(path.delimiter).filter(Boolean);
  return dirs.flatMap((d) => LINUX_NAMES.map((n) => path.join(d, n)));
}

/** The first browser that exists, or null. @param {{ platform?: string, env?: NodeJS.ProcessEnv, exists?: (p: string) => boolean }} [o] */
export function findBrowser({ platform = process.platform, env = process.env, exists = fs.existsSync } = {}) {
  return browserCandidates(platform, env).find((p) => exists(p)) || null;
}

/** The fixed command line: no shell, and the only variable parts are the card's own path and a throwaway profile folder. */
export function browserArgs(/** @type {string} */ svgPath, /** @type {string} */ pngPath, /** @type {string} */ profileDir) {
  return [
    "--headless=new",
    "--disable-gpu",
    "--hide-scrollbars",
    "--force-device-scale-factor=2",
    "--window-size=1200,630",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-background-networking",
    "--disable-component-update",
    "--disable-sync",
    "--disable-default-apps",
    "--use-mock-keychain", // never touches the macOS keychain, so no prompt
    "--password-store=basic", // the same on Linux
    `--user-data-dir=${profileDir}`,
    `--screenshot=${pngPath}`,
    pathToFileURL(svgPath).href
  ];
}

/**
 * Draws the SVG as a PNG (2400 x 1260). Returns { ok: true } or { ok: false, reason }. Never throws.
 * @param {{ svgPath: string, pngPath: string, browser?: string | null, run?: typeof spawnSync }} p
 */
export function renderPng({ svgPath, pngPath, browser = findBrowser(), run = spawnSync }) {
  if (!browser) return { ok: false, reason: "no-browser" };
  let profile = "";
  try {
    profile = fs.mkdtempSync(path.join(os.tmpdir(), "sparelimit-png-"));
    try { fs.rmSync(pngPath, { force: true }); } catch { /* a stale picture is replaced or the run fails below */ }
    const r = run(browser, browserArgs(svgPath, pngPath, profile), { timeout: 30000, stdio: "ignore" });
    if (r.error || r.status !== 0) return { ok: false, reason: "browser-failed" };
    const head = fs.readFileSync(pngPath).subarray(0, 8);
    if (!head.equals(PNG_SIGNATURE)) return { ok: false, reason: "browser-failed" };
    return { ok: true };
  } catch {
    return { ok: false, reason: "browser-failed" };
  } finally {
    if (profile) { try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* a temp folder left behind is harmless */ } }
  }
}
