import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { MCP_TOOLS } from "../src/mcp.mjs";
import { ROOT } from "./helpers.mjs";

const read = (/** @type {string} */ f) => fs.readFileSync(path.join(ROOT, f), "utf8");

test("the plugin manifest carries the package's version, so a release cannot ship two different ones", () => {
  assert.equal(JSON.parse(read(".claude-plugin/plugin.json")).version, JSON.parse(read("package.json")).version);
});

test("the plugin starts this program's own MCP server from the plugin's folder", () => {
  const server = JSON.parse(read(".mcp.json")).mcpServers.sparelimit;
  assert.equal(server.command, "node");
  assert.deepEqual(server.args, ["${CLAUDE_PLUGIN_ROOT}/sparelimit.mjs", "mcp"]);
});

test("the skill names only tools the server really has, and never calls a figure a saving it made", () => {
  const skill = read("skills/where-my-limit-went/SKILL.md");
  const named = [...skill.matchAll(/`(sparelimit_[a-z_]+)`/g)].map((m) => m[1]);
  assert.ok(named.includes("sparelimit_replay_past"));
  for (const n of named) assert.ok(MCP_TOOLS.some((t) => t.name === n), `${n} is not a tool of the server`);
  assert.match(skill, /is not a saving/);
});
