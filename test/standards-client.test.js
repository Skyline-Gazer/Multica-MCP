import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const TOKEN = "b".repeat(64);
const P = "aaaaaaaa-0000-4000-8000-000000000001";
const I = "01a24ad0-8717-72d3-a08a-29a83f13e515";
const A = "3b43710d-3a07-4205-82ff-16b8db5ff088";

// Fake `npx` standing in for the pinned MCP Inspector CLI. It replays the
// envelope shapes and exit codes verified against the real binary:
// tools/call success -> exit 0 {result:{content:[{type:"text",...}]}};
// malformed input -> exit 5 with an isError envelope; unauthorized
// initialize -> exit 3 with no envelope.
function fakeInspector(dir, mode) {
  const script = join(dir, "npx");
  writeFileSync(script, `#!/usr/bin/env node
const args = process.argv.slice(2);
const flag = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const method = flag("--method");
const toolName = flag("--tool-name");
const toolArgs = JSON.parse(flag("--tool-args-json") ?? "{}");
const headers = args.reduce((acc, a, i) => (a === "--header" ? [...acc, args[i + 1]] : acc), []);
const authorized = headers.some(h => h === "Authorization: Bearer ${TOKEN}");
const say = obj => process.stdout.write(JSON.stringify(obj));
if (process.env.FAKE_MODE === "bad-input-passes") {
  // Regression probe: a server that accepts malformed input silently.
  if (method === "tools/call") return say({ result: { content: [{ type: "text", text: JSON.stringify({ data: {} }) }] } });
}
if (method === "initialize") {
  const strict = headers.some(h => h === "Authorization: Bearer definitely-invalid-token");
  if (!authorized && !strict) process.exit(3);
  if (strict) process.exit(3);
  return say({ result: { serverInfo: { name: "fake", version: "1" }, protocolVersion: "2025-06-18", capabilities: { tools: {} } } });
}
if (method === "tools/list") {
  if (!authorized) process.exit(3);
  const tools = ["list_projects","list_issues","get_issue","get_issue_comments","get_agent","get_agent_skills","get_skill","get_workflow","get_squad","get_project","get_project_progress","diagnostics"].map(name => ({ name }));
  return say({ result: { tools } });
}
if (method === "tools/call") {
  if (!authorized) process.exit(3);
  const bad = toolArgs.issue_id === "not-a-uuid" || toolArgs.resource_id === "not-a-uuid";
  if (bad) { say({ result: { content: [{ type: "text", text: JSON.stringify({ error: "invalid_issue_id" }) }], isError: true } }); process.exit(5); }
  if (toolName === "list_projects") return say({ result: { content: [{ type: "text", text: JSON.stringify({ data: [{ id: "${P}", name: "fixture" }] }) }] } });
  if (toolName === "get_issue") return say({ result: { content: [{ type: "text", text: JSON.stringify({ data: { id: toolArgs.issue_id } }) }] } });
  if (toolName === "get_agent") return say({ result: { content: [{ type: "text", text: JSON.stringify({ data: { id: toolArgs.resource_id } }) }] } });
  return say({ result: { content: [{ type: "text", text: JSON.stringify({ data: {} }) }] } });
}
process.exit(4);
`);
  chmodSync(script, 0o755);
}

function run(overrides = {}) {
  const dir = mkdtempSync(join(tmpdir(), "standards-"));
  fakeInspector(dir, overrides.mode);
  const outFile = join(dir, "results.json");
  const result = spawnSync(process.execPath, ["scripts/standards-mcp-client.mjs"], {
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${dir}:${process.env.PATH}`,
      FAKE_MODE: overrides.mode ?? "",
      STANDARDS_GATEWAY_URL: overrides.gateway ?? "http://127.0.0.1:9",
      STANDARDS_MCP_TOKEN: overrides.token ?? TOKEN,
      STANDARDS_FIXTURES: overrides.fixtures ?? JSON.stringify({ project_id: P, issue_id: I, agent_id: A }),
      STANDARDS_RESULTS_OUTPUT: outFile,
      GITHUB_SHA: "c".repeat(40),
      GITHUB_RUN_ATTEMPT: "1",
    },
  });
  let report = null;
  try { report = JSON.parse(readFileSync(outFile, "utf8")); } catch { /* absent on config failure */ }
  return { ...result, report };
}

test("configuration failures block without contacting any endpoint", () => {
  const missingToken = run({ token: "" });
  assert.equal(missingToken.status, 2);
  assert.match(missingToken.stderr, /STANDARDS_BLOCKED missing STANDARDS_MCP_TOKEN/);
  const badHost = run({ gateway: "https://multica-mcp.r7a.workers.dev" });
  assert.equal(badHost.status, 2);
  assert.match(badHost.stderr, /STANDARDS_BLOCKED gateway host must be/);
  const prefix = run({ gateway: "https://multica-mcp-qualification.r7a.workers.dev/prod" });
  assert.equal(prefix.status, 2);
  assert.match(prefix.stderr, /path prefix/);
});

test("all eight protocol checks pass against a conforming endpoint", () => {
  const { status, stdout, report } = run();
  assert.equal(status, 0, stdout);
  for (const name of ["initialize", "tools_discovery", "session_reconnect", "read_list_projects", "read_get_issue", "read_get_agent", "error_handling_bad_input", "error_handling_unauthorized"]) {
    assert.match(stdout, new RegExp(`STANDARDS_CHECK ${name}=PASS`), name);
  }
  assert.match(stdout, /STANDARDS_CLIENT rows=8 pass=8 fail=0/);
  assert.equal(report.git_sha, "c".repeat(40));
  assert.equal(report.run_attempt, 1);
  assert.equal(report.client, "@modelcontextprotocol/inspector@2.18.0");
  assert.equal(report.results.every(item => item.status === "PASS"), true);
});

test("a server that silently accepts malformed input fails the error check", () => {
  const { status, stdout, report } = run({ mode: "bad-input-passes" });
  assert.equal(status, 1);
  assert.match(stdout, /STANDARDS_CHECK error_handling_bad_input=FAIL/);
  assert.equal(report.results.find(item => item.name === "error_handling_bad_input").status, "FAIL");
});

test("token material never appears in output or the report", () => {
  const { stdout, report } = run();
  assert.doesNotMatch(stdout, new RegExp(TOKEN));
  assert.doesNotMatch(JSON.stringify(report), new RegExp(TOKEN));
});
