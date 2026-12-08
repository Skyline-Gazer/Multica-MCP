#!/usr/bin/env node
// Independent standards-based MCP client qualification (§5 evidence lane).
// The client is the official MCP Inspector CLI, pinned by version; this runner
// only spawns it, parses its `--format json` envelopes and records verdicts.
// It deliberately shares no runtime code with scripts/lib/qualification.mjs so
// the two evidence lanes stay independent. Prints no credentials and no
// response payloads.
import { execFile } from "node:child_process";
import { renameSync, writeFileSync } from "node:fs";
import { promisify } from "node:util";
import { resolveGateway } from "./lib/standards-gateway.mjs";

const run = promisify(execFile);
const EXIT = { PASS: 0, FAIL: 1, CONFIG: 2 };
const INSPECTOR = "@modelcontextprotocol/inspector";
// Probe-verified against a local MCP server: same binary, same flags, same
// envelope shapes. Override only with a deliberate Owner/agent decision.
const INSPECTOR_VERSION = process.env.STANDARDS_INSPECTOR_VERSION ?? "2.18.0";
const base = process.env.STANDARDS_GATEWAY_URL;
const token = process.env.STANDARDS_MCP_TOKEN;
const output = process.env.STANDARDS_RESULTS_OUTPUT ?? "standards-client-results.json";
const timeoutMs = Number(process.env.STANDARDS_TIMEOUT_MS ?? 60000);
const fixtures = (() => {
  try { return JSON.parse(process.env.STANDARDS_FIXTURES ?? "{}"); } catch { return {}; }
})();

function failConfig(message) {
  console.error(`STANDARDS_BLOCKED ${message}`);
  process.exit(EXIT.CONFIG);
}
let gateway;
try { gateway = resolveGateway(base); } catch (error) { failConfig(error.message); }
if (!token) failConfig("missing STANDARDS_MCP_TOKEN");
if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) failConfig("STANDARDS_TIMEOUT_MS must be a positive number");
const mcpUrl = `${gateway.origin}/mcp`;

// Inspector CLI exit semantics (verified): 0 success; 5 tool-level isError with
// the envelope still on stdout; nonzero connection/auth failure with no
// usable envelope.
// bearerOverride replaces the Authorization header outright; duplicate header
// names would concatenate and test an unnatural state instead of a clean denial.
async function inspector(method, args = [], bearerOverride) {
  return run("npx", ["-y", `${INSPECTOR}@${INSPECTOR_VERSION}`,
    "--cli", "--transport", "http", "--server-url", mcpUrl,
    "--header", `Authorization: Bearer ${bearerOverride ?? token}`,
    "--method", method, "--format", "json", ...args], { timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024 });
}
const envelopeOf = text => {
  const start = String(text ?? "").indexOf("{");
  if (start < 0) return null;
  try { return JSON.parse(text.slice(start)); } catch { return null; }
};
// A tools/call result carries data in result.structuredContent or as a JSON
// string in the first text content block (verified envelope shapes).
const unwrap = result => {
  if (result?.structuredContent !== undefined) return result.structuredContent;
  const first = result?.content?.find?.(c => c?.type === "text");
  if (typeof first?.text === "string") {
    try { return JSON.parse(first.text); } catch { return first.text; }
  }
  return result;
};
const asData = value => {
  if (Array.isArray(value)) return value;
  if (Array.isArray(value?.data)) return value.data;
  if (Array.isArray(value?.items)) return value.items;
  if (Array.isArray(value?.projects)) return value.projects;
  return value?.data ?? value;
};

const checks = [];
async function check(name, runIt) {
  try {
    await runIt();
    checks.push({ name, status: "PASS" });
    console.log(`STANDARDS_CHECK ${name}=PASS`);
  } catch (error) {
    const reason = String(error?.stderr ?? error?.message ?? error).replaceAll(token, "<redacted>").slice(0, 200);
    checks.push({ name, status: "FAIL", reason });
    console.log(`STANDARDS_CHECK ${name}=FAIL`);
  }
}

await check("initialize", async () => {
  const { stdout } = await inspector("initialize");
  const init = envelopeOf(stdout)?.result;
  if (!init?.protocolVersion) throw new Error("no protocolVersion in initialize result");
  if (!init?.serverInfo?.name) throw new Error("no serverInfo in initialize result");
  if (!init?.capabilities?.tools) throw new Error("server does not advertise tools capability");
});

await check("tools_discovery", async () => {
  const { stdout } = await inspector("tools/list");
  const tools = envelopeOf(stdout)?.result?.tools;
  if (!Array.isArray(tools) || tools.length < 10) throw new Error(`tool list too small (${tools?.length})`);
  if (!tools.every(tool => typeof tool?.name === "string")) throw new Error("malformed tool entry");
});

await check("session_reconnect", async () => {
  // Two independent connections must each complete initialize + tools/list:
  // the session behavior the supported Streamable-HTTP transport provides.
  await inspector("initialize");
  const { stdout } = await inspector("tools/list");
  if (!envelopeOf(stdout)?.result?.tools) throw new Error("second connection returned no tools");
});

const listArgs = { view: "compact", format: "json" };
await check("read_list_projects", async () => {
  const { stdout } = await inspector("tools/call", ["--tool-name", "list_projects", "--tool-args-json", JSON.stringify(listArgs)]);
  const result = envelopeOf(stdout)?.result;
  if (result?.isError) throw new Error("tool returned isError");
  const records = asData(unwrap(result));
  if (!Array.isArray(records) || records.length === 0) throw new Error("no project records");
  if (fixtures.project_id && !records.some(r => String(r?.id).toLowerCase() === String(fixtures.project_id).toLowerCase())) {
    throw new Error("configured fixture project missing from list");
  }
});

if (fixtures.issue_id) await check("read_get_issue", async () => {
  const { stdout } = await inspector("tools/call", ["--tool-name", "get_issue", "--tool-args-json", JSON.stringify({ ...listArgs, issue_id: fixtures.issue_id })]);
  const result = envelopeOf(stdout)?.result;
  if (result?.isError) throw new Error("tool returned isError");
  const data = unwrap(result);
  const id = data?.id ?? data?.data?.id ?? data?.issue?.id;
  if (String(id).toLowerCase() !== String(fixtures.issue_id).toLowerCase()) throw new Error("issue id mismatch");
});

if (fixtures.agent_id) await check("read_get_agent", async () => {
  const { stdout } = await inspector("tools/call", ["--tool-name", "get_agent", "--tool-args-json", JSON.stringify({ ...listArgs, resource_id: fixtures.agent_id })]);
  const result = envelopeOf(stdout)?.result;
  if (result?.isError) throw new Error("tool returned isError");
  const data = unwrap(result);
  const id = data?.id ?? data?.data?.id;
  if (String(id).toLowerCase() !== String(fixtures.agent_id).toLowerCase()) throw new Error("agent id mismatch");
});

await check("error_handling_bad_input", async () => {
  // A malformed identifier must surface as a protocol-level tool error
  // (isError envelope, exit 5), never a crash and never a silent success.
  const tool = fixtures.issue_id ? "get_issue" : "list_projects";
  const key = fixtures.issue_id ? "issue_id" : "resource_id";
  const probe = { ...listArgs, [key]: "not-a-uuid" };
  let envelope;
  try {
    const { stdout } = await inspector("tools/call", ["--tool-name", tool, "--tool-args-json", JSON.stringify(probe)]);
    envelope = envelopeOf(stdout);
  } catch (error) {
    // Exit 5 with an isError envelope is exactly the expected protocol
    // behavior; the CLI signals tool errors through a nonzero exit.
    envelope = envelopeOf(error?.stdout);
    if (!envelope && typeof error?.code === "number" && error.code !== 5) throw new Error(`unexpected exit ${error.code} without an envelope`);
  }
  if (!envelope?.result?.isError) throw new Error("malformed input did not produce a tool error envelope");
});

await check("error_handling_unauthorized", async () => {
  // A wrong bearer must fail the connection, not degrade to anonymous reads.
  let rejected = false;
  try {
    const { stdout } = await inspector("initialize", [], "definitely-invalid-token");
    rejected = !envelopeOf(stdout)?.result?.protocolVersion;
  } catch { rejected = true; }
  if (!rejected) throw new Error("unauthorized probe unexpectedly succeeded");
});

const summary = {
  generated_at: new Date().toISOString(),
  git_sha: process.env.GITHUB_SHA ?? null,
  run_attempt: process.env.GITHUB_RUN_ATTEMPT ? Number(process.env.GITHUB_RUN_ATTEMPT) : null,
  base_url: gateway.origin,
  client: `${INSPECTOR}@${INSPECTOR_VERSION}`,
  checks: checks.length,
  pass: checks.filter(item => item.status === "PASS").length,
  fail: checks.filter(item => item.status === "FAIL").length,
  results: checks,
};
const temp = `${output}.tmp`;
writeFileSync(temp, `${JSON.stringify(summary, null, 2)}\n`);
renameSync(temp, output);
console.log(`STANDARDS_CLIENT rows=${summary.checks} pass=${summary.pass} fail=${summary.fail} output=${output}`);
if (summary.fail) process.exit(EXIT.FAIL);
process.exit(EXIT.PASS);
