#!/usr/bin/env node
// Data-driven E2E matrix runner. It never writes upstream data and never prints credentials.
// Required: QUALIFICATION_BASE_URL, QUALIFICATION_TOKEN, QUALIFICATION_FIXTURES (JSON or path).
// Exit: 0 all applicable rows PASS, 1 FAIL, 2 config BLOCKED, 3 fixture/credential BLOCKED.
import { readFileSync, writeFileSync } from "node:fs";

const EXIT = { PASS: 0, FAIL: 1, CONFIG: 2, BLOCKED: 3 };
const base = process.env.QUALIFICATION_BASE_URL;
const token = process.env.QUALIFICATION_TOKEN;
const fixtureInput = process.env.QUALIFICATION_FIXTURES;
const timeoutMs = Number(process.env.QUALIFICATION_TIMEOUT_MS ?? 15000);
const outputPath = process.env.QUALIFICATION_OUTPUT ?? "qualification-results.json";

if (!base || !token) {
  console.error("QUALIFICATION_BLOCKED missing QUALIFICATION_BASE_URL or QUALIFICATION_TOKEN");
  process.exit(EXIT.CONFIG);
}
let baseUrl;
try {
  baseUrl = new URL(base);
} catch {
  console.error("QUALIFICATION_BLOCKED invalid QUALIFICATION_BASE_URL");
  process.exit(EXIT.CONFIG);
}
const local = baseUrl.hostname === "localhost" || baseUrl.hostname === "127.0.0.1";
if (!local && !/^multica-mcp-qualification\.[a-z0-9-]+\.workers\.dev$/.test(baseUrl.hostname)) {
  console.error("QUALIFICATION_BLOCKED gateway is not an isolated qualification hostname");
  process.exit(EXIT.CONFIG);
}
if (baseUrl.protocol !== "https:" && !/^http:\/\/(localhost|127\.0\.0\.1)([:/]|$)/.test(baseUrl.href)) {
  console.error("QUALIFICATION_BLOCKED gateway must be HTTPS (HTTP only for localhost)");
  process.exit(EXIT.CONFIG);
}
if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
  console.error("QUALIFICATION_BLOCKED invalid QUALIFICATION_TIMEOUT_MS");
  process.exit(EXIT.CONFIG);
}

function readFixtures(value) {
  if (!value) return {};
  try {
    const text = value.trim().startsWith("{") ? value : readFileSync(value, "utf8");
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("fixtures must be an object");
    return parsed;
  } catch {
    console.error("QUALIFICATION_BLOCKED QUALIFICATION_FIXTURES is not valid JSON or a readable path");
    process.exit(EXIT.CONFIG);
  }
}
const fixtures = readFixtures(fixtureInput);

function rows() {
  const lines = readFileSync("docs/audit/11_E2E_Qualification_Matrix.tsv", "utf8").replace(/(?:\r?\n)+$/, "").split(/\r?\n/);
  const header = lines.shift().split("\t");
  return lines.map(line => Object.fromEntries(header.map((key, index) => [key, line.split("\t")[index]])));
}

function fixtureFor(tool) {
  if (tool === "diagnostics") return {};
  if (tool === "list_projects") return fixtures.project_id ? { project_id: fixtures.project_id } : null;
  if (tool === "list_issues") return fixtures.issue_id ? { issue_id: fixtures.issue_id, project_id: fixtures.project_id } : null;
  if (tool.startsWith("list_")) return {};
  if (tool === "get_issue_duplicates") return fixtures.issue_id && fixtures.duplicate_issue_id ? { issue_id: fixtures.issue_id, duplicate_issue_id: fixtures.duplicate_issue_id } : null;
  if (tool === "get_issue_children") return fixtures.issue_id && fixtures.child_issue_id ? { issue_id: fixtures.issue_id, child_issue_id: fixtures.child_issue_id } : null;
  if (tool === "fetch_resource" || tool.startsWith("get_issue") || tool === "get_active_task") {
    return fixtures.issue_id ? { issue_id: fixtures.issue_id } : null;
  }
  if (tool.startsWith("get_project")) return fixtures.project_id ? { project_id: fixtures.project_id } : null;
  if (tool.startsWith("get_agent")) return fixtures.agent_id ? { resource_id: fixtures.agent_id } : null;
  if (tool.startsWith("get_skill")) return fixtures.skill_id ? { resource_id: fixtures.skill_id } : null;
  if (tool === "get_workflow") return fixtures.workflow_id ? { resource_id: fixtures.workflow_id } : null;
  if (tool.startsWith("get_squad")) return fixtures.squad_id ? { resource_id: fixtures.squad_id } : null;
  return {};
}

function idFor(tool, fixture) {
  if (tool.startsWith("get_project")) return fixture.project_id;
  if (tool.startsWith("get_agent") || tool.startsWith("get_skill") || tool === "get_workflow" || tool.startsWith("get_squad")) return fixture.resource_id;
  return fixture.issue_id;
}

function restPath(row, fixture) {
  let path = row.route;
  path = path.replace("{id}", idFor(row.tool, fixture) ?? "");
  path = path.replace("{issue_id}", fixture.issue_id ?? "");
  path = path.replace("{project_id}", fixture.project_id ?? "");
  path = path.replace("{resource_id}", fixture.resource_id ?? "");
  return path;
}

class Client {
  constructor() { this.session = null; this.protocol = null; this.sequence = 0; }
  async request(path, init = {}) {
    const target = new URL(path, baseUrl);
    if (target.origin !== baseUrl.origin) throw new Error("refusing cross-origin resource URL");
    const response = await fetch(target, {
      ...init,
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json, text/event-stream", ...(init.headers ?? {}) },
    });
    if (response.status >= 300 && response.status < 400) throw new Error(`redirect refused: ${response.status}`);
    const type = (response.headers.get("content-type") ?? "").toLowerCase();
    const text = await response.text();
    return { response, type, text };
  }
  async rest(path) {
    const { response, text } = await this.request(path);
    if (!response.ok) throw new Error(`REST ${response.status}`);
    try { return JSON.parse(text); } catch { throw new Error("REST returned invalid JSON"); }
  }
  async rpc(method, params, notification = false) {
    const id = notification ? undefined : ++this.sequence;
    const body = { jsonrpc: "2.0", method, params };
    if (!notification) body.id = id;
    const headers = { "Content-Type": "application/json" };
    if (this.protocol) headers["MCP-Protocol-Version"] = this.protocol;
    if (this.session) headers["Mcp-Session-Id"] = this.session;
    const { response, type, text } = await this.request("/mcp", { method: "POST", headers, body: JSON.stringify(body) });
    const session = response.headers.get("mcp-session-id");
    if (session) this.session = session;
    if (notification) {
      if (response.status !== 202) throw new Error(`notification HTTP ${response.status}`);
      return null;
    }
    if (!response.ok) throw new Error(`MCP ${method} HTTP ${response.status}`);
    let message;
    if (type.includes("text/event-stream")) {
      const messages = text.replace(/\r\n?/g, "\n").split(/\n\n/).flatMap(block => block.split("\n").filter(line => line.startsWith("data:")).map(line => {
        try { return JSON.parse(line.slice(5).trim()); } catch { return null; }
      })).filter(Boolean);
      message = messages.find(item => item.id === id);
    } else {
      try { message = JSON.parse(text); } catch { throw new Error(`MCP ${method} invalid JSON`); }
    }
    if (!message) throw new Error(`MCP ${method} no response`);
    if (message.jsonrpc !== "2.0" || message.id !== id) throw new Error(`MCP ${method} response id mismatch`);
    if (message.error) throw new Error(`MCP ${method} error ${message.error.code ?? ""}`);
    return message.result;
  }
  async initialize() {
    const result = await this.rpc("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "matrix-runner", version: "1" } });
    if (!result?.protocolVersion) throw new Error("initialize returned no protocolVersion");
    this.protocol = result.protocolVersion;
    await this.rpc("notifications/initialized", {}, true);
    return result;
  }
  async callToolText(name, args) {
    const result = await this.rpc("tools/call", { name, arguments: args });
    if (result?.isError) throw new Error(`tool ${name} isError`);
    const text = result?.content?.find(item => item.type === "text")?.text;
    if (typeof text !== "string") throw new Error(`tool ${name} returned no text`);
    return text;
  }
  async callTool(name, args) {
    const text = await this.callToolText(name, args);
    try { return JSON.parse(text); } catch { throw new Error(`tool ${name} returned invalid JSON`); }
  }
}

function mcpArgs(tool, fixture) {
  const opts = { view: "compact", format: "json" };
  if (tool === "list_projects") return opts;
  if (tool === "list_issues") return { ...opts, limit: 5 };
  if (tool.startsWith("get_project")) return { ...opts, project_id: fixture.project_id };
  if (tool.startsWith("get_agent") || tool.startsWith("get_skill") || tool === "get_workflow" || tool.startsWith("get_squad")) return { ...opts, resource_id: fixture.resource_id };
  return { ...opts, issue_id: fixture.issue_id };
}

function arrayFrom(value) {
  if (Array.isArray(value)) return value;
  if (Array.isArray(value?.items)) return value.items;
  if (Array.isArray(value?.data)) return value.data;
  if (Array.isArray(value?.data?.items)) return value.data.items;
  return null;
}

function assertResult(tool, body, fixture) {
  if (body === null || typeof body !== "object") throw new Error("response is not an object");
  if (tool === "list_projects" || tool === "list_issues" || tool.startsWith("list_")) {
    const records = arrayFrom(body);
    if (!records) throw new Error("list response has no records");
    if (tool === "list_projects" && fixture.project_id) {
      if (records.length !== 1 || records[0]?.id?.toLowerCase() !== fixture.project_id.toLowerCase()) throw new Error("project list must contain exactly the fixture project");
    }
    if (tool === "list_issues" && fixture.issue_id && records.length === 0) throw new Error("issue list is empty for a project with an issue fixture");
    if (fixture.project_id && records.some(record => record?.project_id && record.project_id.toLowerCase() !== fixture.project_id.toLowerCase())) throw new Error("list contains a foreign project record");
    return;
  }
  if (tool === "get_issue") {
    if (!fixture.issue_id || body?.data?.id?.toLowerCase() !== fixture.issue_id.toLowerCase()) throw new Error("issue id mismatch or missing");
    return;
  }
  if (tool === "get_project") {
    if (!fixture.project_id || body?.data?.id?.toLowerCase() !== fixture.project_id.toLowerCase()) throw new Error("project id mismatch or missing");
    return;
  }
  if (tool === "diagnostics") {
    if (body.configured !== true || body.upstream?.account?.status !== "PASS") throw new Error("diagnostics account probe did not pass");
    if (body.upstream?.projects?.status !== "PASS") throw new Error("diagnostics project probe did not pass");
    return;
  }
  if (tool === "fetch_resource") {
    if (body.data === undefined || body.data === null) throw new Error("reference response has no redeemed data");
    return;
  }
  if (tool === "get_project_progress") {
    const data = body?.data;
    const fields = ["completed","total","completed_count","total_count","scope_count","cancelled_count","percent","percentage","done","in_progress","estimate","estimated_completion","trend","segments","progress"];
    const hasValue = value => value !== undefined && value !== null;
    const usable = Array.isArray(data)
      ? data.some(record => record && fields.some(field => hasValue(record[field])))
      : data && typeof data === "object" && fields.some(field => hasValue(data[field]));
    if (!usable) throw new Error("project progress has no usable fields");
    return;
  }
  if (tool === "get_active_task") {
    if (Array.isArray(body) || Array.isArray(body?.data)) return;
    if (!body?.data || typeof body.data !== "object" || Object.keys(body.data).length === 0) throw new Error("active task response is empty");
    return;
  }
  if (body?.data === undefined || body.data === null || typeof body.data !== "object") throw new Error("response has no data object or array");
  const directResource = new Set(["get_agent", "get_skill", "get_workflow", "get_squad"]);
  if (directResource.has(tool) && (!fixture.resource_id || body.data.id?.toLowerCase() !== fixture.resource_id.toLowerCase())) throw new Error("resource id mismatch or missing");
  if (tool === "get_issue_children") {
    const records = arrayFrom(body) ?? (Array.isArray(body?.data?.children) ? body.data.children : Array.isArray(body?.data?.issues) ? body.data.issues : Array.isArray(body?.issues) ? body.issues : []);
    if (!fixture.child_issue_id || !records.some(record => (record?.id ?? record)?.toString().toLowerCase() === fixture.child_issue_id.toLowerCase())) throw new Error("child relationship does not match fixture");
  }
  if (tool === "get_issue_duplicates") {
    const related = [body.data.duplicate_of, ...(Array.isArray(body.data.duplicates) ? body.data.duplicates : [])]
      .map(value => typeof value === "string" ? value : value?.id ?? value?.issue_id ?? value?.issueId)
      .filter(Boolean)
      .map(value => value.toLowerCase());
    if (!fixture.duplicate_issue_id || !related.includes(fixture.duplicate_issue_id.toLowerCase())) throw new Error("duplicate relationship does not match fixture");
  }
}

async function executeRest(row, fixture) {
  const client = new Client();
  if (row.tool === "fetch_resource") {
    const comments = await client.rest(`/api/v1/issues/${fixture.issue_id}/comments?view=compact&format=json&delivery=reference`);
    const url = comments?.resource?.url;
    if (typeof url !== "string") throw new Error("reference delivery returned no URL");
    return client.rest(url);
  }
  const path = restPath(row, fixture);
  if (row.tool === "diagnostics") return client.rest(path);
  const extra = row.tool === "list_issues" ? "view=compact&format=json&limit=5" : "view=compact&format=json";
  return client.rest(path + (path.includes("?") ? "&" : "?") + extra);
}

async function executeMcp(client, row, fixture) {
  if (row.tool === "fetch_resource") {
    const comments = await client.callTool("get_issue_comments", { issue_id: fixture.issue_id, view: "compact", format: "json", delivery: "reference" });
    const url = comments?.resource?.url;
    if (typeof url !== "string") throw new Error("reference delivery returned no URL");
    return client.callTool("fetch_resource", { url });
  }
  return client.callTool(row.tool, mcpArgs(row.tool, fixture));
}

const volatile = new Set(["source","observed_at","view","returned_rows","expires_at","url","next_cursor"]);
function stable(value) {
  if (Array.isArray(value)) return value.map(stable).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).filter(key => !volatile.has(key)).sort().map(key => [key, stable(value[key])]));
  return value;
}

async function main() {
  const matrix = rows();
  if (process.env.QUALIFICATION_PLAN_ONLY === "1") {
    const plan = matrix.map(row => {
      const fixture = fixtureFor(row.tool);
      return { matrix_id: row.matrix_id, tool: row.tool, transports: row.transports.split(",").map(v => v.trim()), status: fixture ? "PLANNED" : "BLOCKED_FIXTURE" };
    });
    const summary = { generated_at: new Date().toISOString(), base_url: baseUrl.origin, plan_only: true, rows: plan.length, pass: 0, fail: 0, blocked: plan.filter(row => row.status === "BLOCKED_FIXTURE").length, results: plan };
    writeFileSync(outputPath, JSON.stringify(summary, null, 2) + "\n");
    console.log(`MATRIX_PLAN rows=${summary.rows} blocked=${summary.blocked} output=${outputPath}`);
    process.exit(EXIT.PASS);
  }
  const results = [];
  const mcp = new Client();
  let mcpReady = false;
  for (const row of matrix) {
    if (process.env.QUALIFICATION_DEBUG) console.error(`ROW ${row.matrix_id} ${row.tool}`);
    const fixture = fixtureFor(row.tool);
    const transports = row.transports.split(",").map(value => value.trim()).filter(Boolean);
    const rowResult = { matrix_id: row.matrix_id, tool: row.tool, transports, status: "PASS", checks: [] };
    const bodies = {};
    for (const transport of transports) {
      if (process.env.QUALIFICATION_DEBUG) console.error(`  ${transport}`);
      if (!fixture) {
        rowResult.checks.push({ transport, status: "BLOCKED", reason: "missing fixture" });
        rowResult.status = "BLOCKED";
        continue;
      }
      try {
        let body;
        if (transport === "REST") body = await executeRest(row, fixture);
        else if (transport === "MCP") {
          if (!mcpReady) { await mcp.initialize(); mcpReady = true; }
          body = await executeMcp(mcp, row, fixture);
        } else {
          rowResult.checks.push({ transport, status: "FAIL", reason: `unknown transport ${transport}` });
          rowResult.status = "FAIL";
          continue;
        }
        assertResult(row.tool, body, fixture);
        bodies[transport] = body;
        rowResult.checks.push({ transport, status: "PASS" });
      } catch (error) {
        rowResult.checks.push({ transport, status: "FAIL", reason: error.message });
        rowResult.status = "FAIL";
      }
    }
    if (process.env.QUALIFICATION_SEMANTIC !== "0" && rowResult.status === "PASS" && bodies.REST && bodies.MCP && row.tool !== "diagnostics" && JSON.stringify(stable(bodies.REST.data)) !== JSON.stringify(stable(bodies.MCP.data))) {
      rowResult.checks.push({ transport: "REST/MCP", status: "FAIL", reason: "normalized data differs" });
      rowResult.status = "FAIL";
    }
    results.push(rowResult);
  }
  const listRow = results.find(row => row.matrix_id === "E2E-02");
  if (listRow?.status === "PASS") {
    try {
      const rest = await new Client().rest("/api/v1/issues?view=compact&format=json&limit=5");
      const tsvText = await mcp.callToolText("list_issues", { view: "compact", format: "tsv", fields: "identifier,status", limit: 5 });
      const lines = tsvText.replace(/(?:\r?\n)+$/, "").split(/\r?\n/).filter(line => line && !line.startsWith("#"));
      const tsvRows = lines.slice(1).map(line => line.split("\t"));
      const identifiers = tsvRows.map(cells => cells[0]);
      const restIssues = arrayFrom(rest) ?? [];
      const restIdentifiers = restIssues.map(issue => issue?.identifier).filter(Boolean);
      if (identifiers.length !== restIdentifiers.length || new Set(identifiers).size !== identifiers.length) throw new Error("TSV identifiers differ from REST");
      const statusById = new Map(restIssues.map(issue => [issue.identifier, issue.status]));
      const decode = value => value === "\\N" ? null : value === "\\M" ? undefined : value;
      if (tsvRows.some(cells => !statusById.has(cells[0]) || statusById.get(cells[0]) !== decode(cells[1]))) throw new Error("TSV statuses differ from REST");
      const page0 = arrayFrom(await new Client().rest("/api/v1/issues?view=compact&format=json&limit=1&offset=0")) ?? [];
      const page1 = arrayFrom(await new Client().rest("/api/v1/issues?view=compact&format=json&limit=1&offset=1")) ?? [];
      if (page0.length > 1) throw new Error("pagination limit ignored");
      if (page0.length && page1.length && page0[0].id === page1[0].id) throw new Error("pagination offset ignored");
    } catch (error) {
      listRow.status = "FAIL";
      listRow.checks.push({ transport: "TSV/PAGINATION", status: "FAIL", reason: error.message });
    }
  }
  const summary = {
    generated_at: new Date().toISOString(),
    base_url: baseUrl.origin,
    rows: results.length,
    pass: results.filter(row => row.status === "PASS").length,
    fail: results.filter(row => row.status === "FAIL").length,
    blocked: results.filter(row => row.status === "BLOCKED").length,
    results,
  };
  writeFileSync(outputPath, JSON.stringify(summary, null, 2) + "\n");
  console.log(`MATRIX_QUALIFICATION rows=${summary.rows} pass=${summary.pass} fail=${summary.fail} blocked=${summary.blocked} output=${outputPath}`);
  if (summary.fail) process.exit(EXIT.FAIL);
  if (summary.blocked) process.exit(EXIT.BLOCKED);
  process.exit(EXIT.PASS);
}

main().catch(error => {
  console.error(`MATRIX_QUALIFICATION_FAILED ${error.message}`);
  process.exit(EXIT.FAIL);
});
