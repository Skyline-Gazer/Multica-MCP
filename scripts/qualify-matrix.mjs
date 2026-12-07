#!/usr/bin/env node
// Data-driven E2E matrix runner. It never writes upstream data and never prints credentials.
// Required: QUALIFICATION_BASE_URL, QUALIFICATION_TOKEN, QUALIFICATION_FIXTURES (JSON or path).
// Exit: 0 all applicable rows PASS, 1 FAIL, 2 config BLOCKED, 3 fixture/credential BLOCKED.
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { QualificationClient, resolveGateway, readMatrix, stableCompare, semanticCheck, sameData, sameDataSet, listEnvelope, paginationCheck, tsvCheck, PAGINATION_BASELINE_LIMIT, UNORDERED_COLLECTION_TOOLS } from "./lib/qualification.mjs";

const EXIT = { PASS: 0, FAIL: 1, CONFIG: 2, BLOCKED: 3 };
const base = process.env.QUALIFICATION_BASE_URL;
const token = process.env.QUALIFICATION_TOKEN;
const fixtureInput = process.env.QUALIFICATION_FIXTURES;
const timeoutMs = Number(process.env.QUALIFICATION_TIMEOUT_MS ?? 15000);
const outputPath = process.env.QUALIFICATION_OUTPUT ?? "qualification-results.json";
const retryPauseMs = Number(process.env.QUALIFICATION_RETRY_PAUSE_MS ?? 2000);

if (!base || !token) {
  console.error("QUALIFICATION_BLOCKED missing QUALIFICATION_BASE_URL or QUALIFICATION_TOKEN");
  process.exit(EXIT.CONFIG);
}
let baseUrl;
try {
  baseUrl = resolveGateway(base);
} catch (error) {
  console.error(`QUALIFICATION_BLOCKED ${error.message}`);
  process.exit(EXIT.CONFIG);
}
if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
  console.error("QUALIFICATION_BLOCKED invalid QUALIFICATION_TIMEOUT_MS");
  process.exit(EXIT.CONFIG);
}
if (!Number.isFinite(retryPauseMs) || retryPauseMs < 0) {
  console.error("QUALIFICATION_BLOCKED invalid QUALIFICATION_RETRY_PAUSE_MS");
  process.exit(EXIT.CONFIG);
}
const runAttempt = process.env.GITHUB_RUN_ATTEMPT ? Number(process.env.GITHUB_RUN_ATTEMPT) : null;
const maxRuntimeMs = Number(process.env.QUALIFICATION_MAX_RUNTIME_MS ?? 0);
if (!Number.isFinite(maxRuntimeMs) || maxRuntimeMs < 0) {
  console.error("QUALIFICATION_BLOCKED invalid QUALIFICATION_MAX_RUNTIME_MS");
  process.exit(EXIT.CONFIG);
}
const startedAt = Date.now();
const deadline = maxRuntimeMs ? startedAt + maxRuntimeMs : null;
const overBudget = () => deadline !== null && Date.now() >= deadline;
// Each request may use at most the remaining budget, so a row cannot silently
// overrun the matrix deadline by a full per-request timeout.
const remainingTimeout = () => deadline === null ? timeoutMs : Math.max(1, Math.min(timeoutMs, deadline - Date.now()));
const retryPause = () => deadline === null ? retryPauseMs : Math.max(0, Math.min(retryPauseMs, deadline - Date.now()));
const newClient = () => new QualificationClient({ baseUrl, token, timeoutMs: remainingTimeout() });

// An interrupted write must not leave a truncated artifact that still parses as
// a smaller record; rename is atomic within the evidence directory.
function writeJsonAtomic(path, value) {
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, JSON.stringify(value, null, 2) + "\n");
  renameSync(temporary, path);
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
// Fixture IDs are interpolated into request paths. They are operator-supplied,
// but a malformed value is a configuration error, not a path to probe.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
for (const key of ["project_id", "issue_id", "child_issue_id", "duplicate_issue_id", "second_project_id", "second_issue_id", "agent_id", "skill_id", "workflow_id", "squad_id"]) {
  if (!Object.hasOwn(fixtures, key)) continue;
  if (typeof fixtures[key] !== "string" || !UUID.test(fixtures[key])) {
    console.error(`QUALIFICATION_BLOCKED QUALIFICATION_FIXTURES.${key} must be a UUID`);
    process.exit(EXIT.CONFIG);
  }
}
// An omitted count leaves completeness unverified. A supplied count must be a
// JSON integer; a quoted or malformed value is a configuration error, not a
// silent request to skip the inventory check.
function issueCount(value) {
  if (!Object.hasOwn(value, "issue_count")) return null;
  const count = value.issue_count;
  if (typeof count !== "number" || !Number.isInteger(count) || count < 2) {
    console.error("QUALIFICATION_BLOCKED QUALIFICATION_FIXTURES.issue_count must be an integer >= 2");
    process.exit(EXIT.CONFIG);
  }
  return count;
}
const expectedIssueCount = issueCount(fixtures);

function rows() {
  return readMatrix(readFileSync("docs/audit/11_E2E_Qualification_Matrix.tsv", "utf8"));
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
  const segment = value => encodeURIComponent(value ?? "");
  path = path.replace("{id}", segment(idFor(row.tool, fixture)));
  path = path.replace("{issue_id}", segment(fixture.issue_id));
  path = path.replace("{project_id}", segment(fixture.project_id));
  path = path.replace("{resource_id}", segment(fixture.resource_id));
  return path;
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
    if (tool === "list_issues") {
      const items = listEnvelope(body, { limit: 5, offset: 0 });
      if (fixture.issue_id && items.length === 0) throw new Error("issue list is empty for a project with an issue fixture");
      // Do not require first-page membership: a valid project-scoped page may
      // not include the fixture issue. Project scope is checked below, and the
      // separate get_issue row proves the fixture's identity.
    }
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
    const recordId = record => (record?.id ?? record?.issue_id ?? record?.issueId)?.toString().toLowerCase();
    if (!fixture.child_issue_id || !records.some(record => recordId(record) === fixture.child_issue_id.toLowerCase())) throw new Error("child relationship does not match fixture");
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
  const client = newClient();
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

const rank = { PASS: 0, BLOCKED_FIXTURE: 1, BLOCKED_DATA_CHANGED: 2, BLOCKED: 2, FAIL: 3 };
function record(row, check) {
  row.checks.push(check);
  if ((rank[check.status] ?? 3) > (rank[row.status] ?? 0)) row.status = check.status;
}
const isBlocked = status => typeof status === "string" && status.startsWith("BLOCKED");
// A request cut short because the shared matrix deadline expired is a budget
// block, not a product failure. A genuine per-request timeout (deadline still
// in the future) stays FAIL.
const budgetCut = error => deadline !== null && error?.kind === "timeout" && overBudget();
const budgetOutcome = outcome => outcome?.status === "FAIL" && budgetCut(outcome)
  ? { ...outcome, status: "BLOCKED_TIME_BUDGET", reason: "matrix runtime budget exhausted during request" }
  : outcome;

// Cross-transport semantic parity: REST read, MCP read, REST read again. Only a
// stable REST bracket can decide PASS/FAIL; a moving fixture is retried and then
// reported as BLOCKED_DATA_CHANGED, never silently accepted.
async function semantic(mcp, row, fixture, firstRest, firstMcp) {
  const unordered = UNORDERED_COLLECTION_TOOLS.includes(row.tool);
  return stableCompare({
    pause: retryPause(),
    stableKey: value => value?.data,
    // For explicitly unordered collections, a reordered REST bracket is still a
    // stable fixture; ordered lists keep the order-sensitive comparison.
    same: unordered ? sameDataSet : sameData,
    sample: async attempt => {
      const before = attempt === 1 ? firstRest : await executeRest(row, fixture);
      const candidate = attempt === 1 ? firstMcp : await executeMcp(mcp, row, fixture);
      const after = await executeRest(row, fixture);
      return { before, candidate, after };
    },
    // Retried samples must satisfy the same fixture assertions as the first read.
    // Matching empty responses cannot pass after a required child or duplicate vanished.
    check: (before, candidate) => {
      assertResult(row.tool, before, fixture);
      assertResult(row.tool, candidate, fixture);
      semanticCheck(before.data, candidate.data, { unordered });
    },
  });
}

const LIST = "/api/v1/issues?view=compact&format=json";
async function tsvContract(mcp) {
  const restList = async () => listEnvelope(await newClient().rest(`${LIST}&limit=5`), { limit: 5, offset: 0 });
  return stableCompare({
    pause: retryPause(),
    sample: async () => {
      const before = await restList();
      const candidate = await mcp.callToolText("list_issues", { view: "compact", format: "tsv", fields: "identifier,status", limit: 5 });
      return { before, candidate, after: await restList() };
    },
    // An empty list cannot demonstrate the TSV row contract; that is a fixture
    // failure, not a vacuously passing zero-row table.
    check: (items, tsv) => {
      if (!items.length) throw new Error("TSV contract requires at least one REST row");
      return tsvCheck(items, tsv, ["identifier", "status"], { source: "multica-cloud", view: "compact", observed_at: true });
    },
  });
}

async function paginationContract(mcp) {
  const page = async (limit, offset) => listEnvelope(await newClient().rest(`${LIST}&limit=${limit}&offset=${offset}`), { limit, offset });
  const ids = items => items.map(item => String(item.id).toLowerCase());
  const expectedCount = expectedIssueCount;
  return stableCompare({
    pause: retryPause(),
    stableKey: value => JSON.stringify([ids(value.baseline), ids(value.tail)]),
    sample: async () => {
      const before = { baseline: await page(PAGINATION_BASELINE_LIMIT, 0) };
      // Always probe the page after the observed baseline, including offset 50.
      const candidate = { page0: await page(1, 0), page1: await page(1, 1) };
      candidate.tail = await page(1, before.baseline.length);
      // MCP must honor a nonzero offset too; the REST probes alone cannot prove it.
      if (!mcp.ready) await mcp.initialize("pagination");
      candidate.mcpPage = listEnvelope(await mcp.callTool("list_issues", { view: "compact", format: "json", limit: 1, offset: 1 }), { limit: 1, offset: 1 });
      const after = { baseline: await page(PAGINATION_BASELINE_LIMIT, 0) };
      after.tail = await page(1, after.baseline.length);
      before.tail = candidate.tail;
      return { before, candidate, after };
    },
    check: (before, candidate) => {
      const detail = paginationCheck(before.baseline, candidate, { expectedCount });
      if (ids(candidate.mcpPage)[0] !== ids(before.baseline)[1]) throw new Error("MCP offset page does not match baseline position 1");
      return detail;
    },
  });
}

async function main() {
  const matrix = rows();
  if (process.env.QUALIFICATION_PLAN_ONLY === "1") {
    const plan = matrix.map(row => {
      const fixture = fixtureFor(row.tool);
      return { matrix_id: row.matrix_id, tool: row.tool, transports: row.transports, status: fixture ? "PLANNED" : "BLOCKED_FIXTURE" };
    });
    const summary = { generated_at: new Date().toISOString(), git_sha: process.env.GITHUB_SHA ?? null, run_attempt: runAttempt, base_url: baseUrl.origin, plan_only: true, rows: plan.length, pass: 0, fail: 0, blocked: plan.filter(row => row.status === "BLOCKED_FIXTURE").length, results: plan };
    writeJsonAtomic(outputPath, summary);
    console.log(`MATRIX_PLAN rows=${summary.rows} blocked=${summary.blocked} output=${outputPath}`);
    process.exit(EXIT.PASS);
  }
  const results = [];
  const mcp = newClient();
  for (const [index, row] of matrix.entries()) {
    if (overBudget()) {
      // Stop issuing requests at the configured budget and report the remainder
      // as blocked, never as passing.
      for (const pending of matrix.slice(index)) {
        results.push({ matrix_id: pending.matrix_id, tool: pending.tool, transports: pending.transports, status: "BLOCKED_TIME_BUDGET", checks: [] });
      }
      break;
    }
    if (process.env.QUALIFICATION_DEBUG) console.error(`ROW ${row.matrix_id} ${row.tool}`);
    const fixture = fixtureFor(row.tool);
    const rowResult = { matrix_id: row.matrix_id, tool: row.tool, transports: row.transports, status: "PASS", checks: [] };
    const bodies = {};
    for (const transport of row.transports) {
      if (!fixture) { record(rowResult, { transport, status: "BLOCKED_FIXTURE", reason: "missing fixture" }); continue; }
      if (overBudget()) { record(rowResult, { transport, status: "BLOCKED_TIME_BUDGET", reason: "matrix runtime budget exhausted" }); continue; }
      try {
        let body;
        if (transport === "REST") body = await executeRest(row, fixture);
        else if (transport === "MCP") {
          mcp.timeoutMs = remainingTimeout();
          if (!mcp.ready) await mcp.initialize("matrix-runner");
          mcp.timeoutMs = remainingTimeout();
          body = await executeMcp(mcp, row, fixture);
        } else throw new Error(`unknown transport ${transport}`);
        assertResult(row.tool, body, fixture);
        bodies[transport] = body;
        record(rowResult, { transport, status: "PASS" });
      } catch (error) {
        if (budgetCut(error)) record(rowResult, { transport, status: "BLOCKED_TIME_BUDGET", reason: "matrix runtime budget exhausted during request" });
        else record(rowResult, { transport, status: "FAIL", reason: error.message });
      }
    }
    if (bodies.REST && bodies.MCP && !overBudget()) {
      mcp.timeoutMs = remainingTimeout();
      const outcome = budgetOutcome(await semantic(mcp, row, fixture, bodies.REST, bodies.MCP));
      record(rowResult, { transport: "REST/MCP", ...outcome });
    } else if (bodies.REST && bodies.MCP && overBudget()) {
      record(rowResult, { transport: "REST/MCP", status: "BLOCKED_TIME_BUDGET", reason: "matrix runtime budget exhausted" });
    }
    if (row.tool === "list_issues" && bodies.REST && bodies.MCP && !overBudget()) {
      mcp.timeoutMs = remainingTimeout();
      record(rowResult, { transport: "TSV", ...budgetOutcome(await tsvContract(mcp)) });
      if (!overBudget()) record(rowResult, { transport: "PAGINATION", ...budgetOutcome(await paginationContract(mcp)) });
      else record(rowResult, { transport: "PAGINATION", status: "BLOCKED_TIME_BUDGET", reason: "matrix runtime budget exhausted" });
    } else if (row.tool === "list_issues" && bodies.REST && bodies.MCP && overBudget()) {
      record(rowResult, { transport: "TSV", status: "BLOCKED_TIME_BUDGET", reason: "matrix runtime budget exhausted" });
      record(rowResult, { transport: "PAGINATION", status: "BLOCKED_TIME_BUDGET", reason: "matrix runtime budget exhausted" });
    }
    results.push(rowResult);
  }
  const summary = {
    generated_at: new Date().toISOString(),
    git_sha: process.env.GITHUB_SHA ?? null,
    run_attempt: runAttempt,
    base_url: baseUrl.origin,
    rows: results.length,
    pass: results.filter(row => row.status === "PASS").length,
    fail: results.filter(row => row.status === "FAIL").length,
    blocked: results.filter(row => isBlocked(row.status)).length,
    results,
  };
  writeJsonAtomic(outputPath, summary);
  console.log(`MATRIX_QUALIFICATION rows=${summary.rows} pass=${summary.pass} fail=${summary.fail} blocked=${summary.blocked} output=${outputPath}`);
  if (summary.fail) process.exit(EXIT.FAIL);
  if (summary.blocked) process.exit(EXIT.BLOCKED);
  process.exit(EXIT.PASS);
}

main().catch(error => {
  console.error(`MATRIX_QUALIFICATION_FAILED ${error.message}`);
  process.exit(EXIT.FAIL);
});
