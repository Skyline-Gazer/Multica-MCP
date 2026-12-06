#!/usr/bin/env node
// Live gateway qualification smoke. Prints no credentials, tokens or business payloads.
// Required environment: GATEWAY_URL, MCP_ACCESS_TOKEN.
// Exit codes: 0 PASS, 1 FAIL, 2 BLOCKED (configuration), 3 PARTIAL (fixture required).
const EXIT = { PASS: 0, FAIL: 1, BLOCKED: 2, PARTIAL: 3 };
const base = process.env.GATEWAY_URL;
const token = process.env.MCP_ACCESS_TOKEN;
const timeoutMs = Number(process.env.LIVE_SMOKE_TIMEOUT_MS ?? 15000);
const required = { GATEWAY_URL: base, MCP_ACCESS_TOKEN: token };
const missing = Object.entries(required).filter(([, value]) => !value).map(([key]) => key);
if (missing.length) {
  console.error(`LIVE_SMOKE_BLOCKED missing ${missing.join(", ")}`);
  process.exit(EXIT.BLOCKED);
}
if (!/^https:\/\//.test(base) && !/^http:\/\/(localhost|127\.0\.0\.1)([:/]|$)/.test(base)) {
  console.error("LIVE_SMOKE_BLOCKED GATEWAY_URL must be HTTPS (HTTP only for localhost)");
  process.exit(EXIT.BLOCKED);
}
let parsedBase;
try {
  parsedBase = new URL(base);
} catch {
  console.error("LIVE_SMOKE_BLOCKED GATEWAY_URL is not a valid URL");
  process.exit(EXIT.BLOCKED);
}
if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
  console.error("LIVE_SMOKE_BLOCKED LIVE_SMOKE_TIMEOUT_MS must be a positive number");
  process.exit(EXIT.BLOCKED);
}

class SmokeFailure extends Error {}
class FixtureRequired extends Error {}
const auth = { Authorization: "Bearer " + token, Accept: "application/json" };
const origin = parsedBase.origin;

async function request(path, init = {}) {
  const response = await fetch(new URL(path, base), {
    ...init,
    redirect: "manual",
    signal: AbortSignal.timeout(timeoutMs),
    headers: { ...auth, ...(init.headers ?? {}) },
  });
  if (response.status >= 300 && response.status < 400) throw new SmokeFailure(`${path} refused redirect`);
  return response;
}

async function restJson(path) {
  const response = await request(path);
  if (!response.ok) throw new SmokeFailure(`${path} HTTP ${response.status}`);
  const type = response.headers.get("content-type") ?? "";
  if (!type.toLowerCase().includes("application/json")) throw new SmokeFailure(`${path} unexpected content-type`);
  try {
    return await response.json();
  } catch {
    throw new SmokeFailure(`${path} invalid JSON`);
  }
}

let sessionId = null;
let protocolVersion = null;
let sequence = 0;

function parseSse(text) {
  const messages = [];
  for (const block of text.replace(/\r\n?/g, "\n").split(/\n\n/)) {
    const data = block.split("\n").filter(line => line.startsWith("data:")).map(line => line.slice(5).trim()).join("\n");
    if (data) messages.push(JSON.parse(data));
  }
  return messages;
}

async function rpc(method, params, { notification = false } = {}) {
  const id = notification ? undefined : ++sequence;
  const body = { jsonrpc: "2.0", method, params };
  if (!notification) body.id = id;
  const headers = { "Content-Type": "application/json", Accept: "application/json, text/event-stream" };
  if (protocolVersion) headers["MCP-Protocol-Version"] = protocolVersion;
  if (sessionId) headers["Mcp-Session-Id"] = sessionId;
  const response = await request("/mcp", { method: "POST", headers, body: JSON.stringify(body) });
  const nextSession = response.headers.get("mcp-session-id");
  if (nextSession) sessionId = nextSession;
  if (notification) {
    if (response.status !== 202) throw new SmokeFailure(`MCP notification expected HTTP 202, received ${response.status}`);
    return null;
  }
  if (!response.ok) throw new SmokeFailure(`MCP ${method} HTTP ${response.status}`);
  const type = response.headers.get("content-type") ?? "";
  let message;
  try {
    if (type.toLowerCase().includes("text/event-stream")) {
      const messages = parseSse(await response.text());
      message = messages.find(item => item.id === id);
      if (!message) throw new SmokeFailure(`MCP ${method} had no matching SSE response`);
    } else {
      message = await response.json();
    }
  } catch (error) {
    if (error instanceof SmokeFailure) throw error;
    throw new SmokeFailure(`MCP ${method} invalid response`);
  }
  if (message.error) throw new SmokeFailure(`MCP ${method} JSON-RPC error ${message.error.code ?? "unknown"}`);
  if (message.id !== id) throw new SmokeFailure(`MCP ${method} response id mismatch`);
  return message.result;
}

async function callTool(name, args) {
  const result = await rpc("tools/call", { name, arguments: args });
  if (!result || typeof result !== "object") throw new SmokeFailure(`tool ${name} returned no result`);
  if (result.isError) throw new SmokeFailure(`tool ${name} returned isError`);
  const text = result.content?.find(item => item.type === "text")?.text;
  if (typeof text !== "string") throw new SmokeFailure(`tool ${name} returned no text content`);
  return text;
}

function parseToolJson(text, name) {
  try {
    return JSON.parse(text);
  } catch {
    throw new SmokeFailure(`tool ${name} returned invalid JSON`);
  }
}

function arrayFrom(value) {
  if (Array.isArray(value)) return value;
  if (Array.isArray(value?.items)) return value.items;
  if (Array.isArray(value?.data)) return value.data;
  if (Array.isArray(value?.data?.items)) return value.data.items;
  return null;
}

function idsOf(records, label) {
  if (records.length && records.some(record => !record?.id)) throw new SmokeFailure(`${label} returned records without ids`);
  const ids = records.map(record => record?.id?.toLowerCase()).filter(Boolean);
  if (new Set(ids).size !== ids.length) throw new SmokeFailure(`${label} returned duplicate ids`);
  return new Set(ids);
}

function sameSet(left, right) {
  return left.size === right.size && [...left].every(value => right.has(value));
}

function validateTsv(text, expectedIdentifiers) {
  const lines = text.replace(/(?:\r?\n)+$/, "").split(/\r?\n/).filter(line => !line.startsWith("#"));
  if (!expectedIdentifiers.size && lines.length === 0) return;
  const header = lines[0]?.split("\t") ?? [];
  if (header.join("\t") !== "identifier\tstatus") throw new SmokeFailure("TSV issue projection does not match requested columns");
  const data = lines.slice(1).map(line => line.split("\t"));
  if (data.some(cells => cells.length !== 2)) throw new SmokeFailure("TSV issue projection has inconsistent columns");
  const identifier = header.indexOf("identifier");
  if (data.some(cells => { const value = cells[identifier]?.trim(); return !value || value === "\\M" || value === "\\N"; })) throw new SmokeFailure("TSV issue projection has a missing identifier");
  if (expectedIdentifiers.size) {
    if (data.length === 0) throw new SmokeFailure("TSV issue projection has no data rows");
    if (data.length !== expectedIdentifiers.size) throw new SmokeFailure("TSV issue projection row count differs from REST");
    const ids = data.map(cells => cells[identifier]);
    if (new Set(ids).size !== ids.length || ids.some(id => !expectedIdentifiers.has(id))) throw new SmokeFailure("TSV issue projection identifiers differ from REST");
  } else if (data.length > 0) throw new SmokeFailure("REST/MCP sample is empty but TSV returned issues");
}

async function readPair(restPath, tool, args, label) {
  const rest = arrayFrom(await restJson(restPath));
  if (!rest) throw new SmokeFailure(`REST ${label} returned an unexpected shape`);
  const mcp = arrayFrom(parseToolJson(await callTool(tool, args), tool));
  if (!mcp) throw new SmokeFailure(`MCP ${tool} returned an unexpected shape`);
  return { rest, mcp, restIds: idsOf(rest, `REST ${label}`), mcpIds: idsOf(mcp, `MCP ${label}`) };
}

async function requireParity(restPath, tool, args, label) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const pair = await readPair(restPath, tool, args, label);
    if (sameSet(pair.restIds, pair.mcpIds)) return pair;
  }
  throw new SmokeFailure(`REST and MCP ${label} lists differ after retry`);
}

async function requireIssues() {
  for (let attempt = 0; attempt < 3; attempt++) {
    const issues = await requireParity("/api/v1/issues?view=compact&format=json&limit=5", "list_issues", { view: "compact", format: "json", limit: 5 }, "issues");
    const identifiers = new Set(issues.rest.map(issue => issue?.identifier).filter(Boolean));
    if (identifiers.size !== issues.rest.length) throw new SmokeFailure("REST issues are missing identifiers");
    const tsv = await callTool("list_issues", { view: "compact", format: "tsv", fields: "identifier,status", limit: 5 });
    try {
      if (issues.restIds.size) validateTsv(tsv, identifiers);
      else {
        validateTsv(tsv, new Set());
        if (tsv.replace(/(?:\r?\n)+$/, "").split(/\r?\n/).filter(line => line && !line.startsWith("#")).length > 1) {
          throw new SmokeFailure("REST/MCP sample is empty but TSV returned issues");
        }
      }
      return issues;
    } catch (error) {
      if (attempt === 2) throw error;
    }
  }
}

async function run() {
  const diagnostics = await restJson("/api/v1/diagnostics?probe=upstream");
  if (diagnostics.configured !== true || diagnostics.upstream?.account?.status !== "PASS") {
    throw new SmokeFailure("diagnostics did not report a configured account PASS");
  }

  const init = await rpc("initialize", {
    protocolVersion: "2025-11-25",
    capabilities: {},
    clientInfo: { name: "multica-live-smoke", version: "2" },
  });
  if (!init?.protocolVersion) throw new SmokeFailure("MCP initialize returned no protocol version");
  protocolVersion = init.protocolVersion;
  await rpc("notifications/initialized", {}, { notification: true });

  const listing = await rpc("tools/list", {});
  const tools = listing?.tools;
  if (!Array.isArray(tools)) throw new SmokeFailure("MCP tools/list returned no tools array");
  const names = new Set(tools.map(tool => tool.name));
  for (const requiredTool of ["list_projects", "list_issues", "get_issue", "get_issue_comments", "get_issue_runs", "get_issue_usage", "get_active_task", "fetch_resource"]) {
    if (!names.has(requiredTool)) throw new SmokeFailure(`MCP tools/list missing ${requiredTool}`);
  }

  const projects = await requireParity("/api/v1/projects", "list_projects", { view: "compact", format: "json" }, "projects");
  const restProjectIds = projects.restIds;
  if (restProjectIds.size === 0) throw new FixtureRequired("no project available");

  const issues = await requireIssues();
  const restIssueIds = issues.restIds;
  const mcpIssueIds = issues.mcpIds;

  const issueId = [...restIssueIds][0] ?? [...mcpIssueIds][0];
  if (!issueId) throw new FixtureRequired("no issue available for issue-scoped tools");

  const issue = parseToolJson(await callTool("get_issue", { issue_id: issueId, view: "compact", format: "json" }), "get_issue");
  if (!issue?.data?.id || issue.data.id.toLowerCase() !== issueId.toLowerCase()) throw new SmokeFailure("get_issue returned a different issue");

  for (const [name, args] of [
    ["get_issue_comments", { issue_id: issueId, view: "compact", format: "json" }],
    ["get_issue_runs", { issue_id: issueId, view: "compact", format: "json" }],
    ["get_issue_usage", { issue_id: issueId, view: "compact", format: "json" }],
    ["get_active_task", { issue_id: issueId, view: "compact", format: "json" }],
  ]) {
    parseToolJson(await callTool(name, args), name);
  }

  const reference = parseToolJson(
    await callTool("get_issue_comments", { issue_id: issueId, view: "compact", format: "json", delivery: "reference" }),
    "get_issue_comments/reference"
  );
  const referenceUrl = reference?.resource?.url;
  if (typeof referenceUrl !== "string" || !referenceUrl.startsWith("/api/v1/resources/")) {
    throw new SmokeFailure("reference delivery returned no signed resource URL");
  }
  const redeemed = await callTool("fetch_resource", { url: referenceUrl });
  let redeemedJson;
  try {
    redeemedJson = JSON.parse(redeemed);
  } catch {
    throw new SmokeFailure("reference redemption returned invalid JSON");
  }
  if (!redeemedJson || typeof redeemedJson !== "object") throw new SmokeFailure("reference redemption returned no object");

  return {
    projects: restProjectIds.size,
    issue_samples: restIssueIds.size,
    tools: names.size,
  };
}

try {
  const result = await run();
  console.log(`LIVE_SMOKE_PASS projects=${result.projects} issue_samples=${result.issue_samples} tools=${result.tools}`);
  process.exit(EXIT.PASS);
} catch (error) {
  if (error instanceof FixtureRequired) {
    console.log(`LIVE_SMOKE_PARTIAL fixture_required=${error.message}`);
    process.exit(EXIT.PARTIAL);
  }
  if (error instanceof SmokeFailure) {
    console.error(`LIVE_SMOKE_FAIL ${error.message}`);
    process.exit(EXIT.FAIL);
  }
  console.error("LIVE_SMOKE_FAIL unexpected_error");
  process.exit(EXIT.FAIL);
}
