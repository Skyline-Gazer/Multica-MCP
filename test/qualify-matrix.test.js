import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const fixtures = {
  project_id: "11111111-1111-4111-8111-111111111111",
  issue_id: "33333333-3333-4333-8333-333333333333",
  agent_id: "44444444-4444-4444-8444-444444444444",
  skill_id: "55555555-5555-4555-8555-555555555555",
  workflow_id: "66666666-6666-4666-8666-666666666666",
  squad_id: "77777777-7777-4777-8777-777777777777",
  duplicate_issue_id: "88888888-8888-4888-8888-888888888888",
  child_issue_id: "99999999-9999-4999-8999-999999999999",
};

function plan(extra = {}) {
  const dir = mkdtempSync(join(tmpdir(), "matrix-"));
  const output = join(dir, "results.json");
  const result = spawnSync(process.execPath, ["scripts/qualify-matrix.mjs"], {
    encoding: "utf8",
    env: {
      ...process.env,
      QUALIFICATION_BASE_URL: "https://multica-mcp-qualification.test.workers.dev",
      QUALIFICATION_TOKEN: "a".repeat(64),
      QUALIFICATION_FIXTURES: JSON.stringify(fixtures),
      QUALIFICATION_OUTPUT: output,
      QUALIFICATION_PLAN_ONLY: "1",
      ...extra,
    },
  });
  return { result, output };
}

test("matrix plan covers all 43 rows and blocks only missing fixtures", () => {
  const { result, output } = plan();
  assert.equal(result.status, 0, result.stderr);
  const summary = JSON.parse(readFileSync(output, "utf8"));
  assert.equal(summary.rows, 43);
  assert.equal(summary.blocked, 0);
  assert.equal(summary.plan_only, true);
  assert.ok(summary.results.every(row => row.status === "PLANNED"));
});

test("matrix plan reports missing fixtures without running", () => {
  const { result, output } = plan({ QUALIFICATION_FIXTURES: "{}" });
  assert.equal(result.status, 0, result.stderr);
  const summary = JSON.parse(readFileSync(output, "utf8"));
  assert.equal(summary.rows, 43);
  assert.ok(summary.blocked > 0);
});

import http from "node:http";
import { readFileSync as read } from "node:fs";

const P = fixtures.project_id;
const I = fixtures.issue_id;
const tools = [...read("docs/audit/11_E2E_Qualification_Matrix.tsv", "utf8").split(/\r?\n/).slice(1).filter(Boolean).map(line => line.split("\t")[2])].filter((v, i, a) => a.indexOf(v) === i);

function startMock() {
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", chunk => (body += chunk));
    req.on("end", () => {
      if (req.method === "POST" && req.url === "/mcp") {
        const message = JSON.parse(body);
        if (message.id === undefined) { res.writeHead(202); return res.end(); }
        const reply = result => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ jsonrpc: "2.0", id: message.id, result })); };
        if (message.method === "initialize") return reply({ protocolVersion: "2025-11-25", capabilities: {}, serverInfo: { name: "mock" } });
        if (message.method === "tools/list") return reply({ tools: tools.map(name => ({ name })) });
        if (message.method === "tools/call") {
          const { name, arguments: args } = message.params;
          let data;
          if (name === "list_projects") data = { data: [{ id: P }] };
          else if (name === "list_issues" && args?.format === "tsv") return reply({ content: [{ type: "text", text: "identifier\tstatus\nABC-1\topen\n" }] });
          else if (name === "list_issues") data = { data: { items: [{ id: I, identifier: "ABC-1", status: "open" }] } };
          else if (name.startsWith("list_")) data = { data: [] };
          else if (name === "get_issue") data = args?.issue_id === I ? { data: { id: I } } : { data: { id: "00000000-0000-4000-8000-000000000000" } };
          else if (name === "get_project_progress") data = { data: { id: P, percent: 50 } };
      else if (name.startsWith("get_project")) data = { data: { id: P } };
          else if (name === "get_issue_comments" && args?.delivery === "reference") data = { resource: { url: "/api/v1/resources/abc.json" } };
          else if (name === "fetch_resource") data = { data: [] };
          else if (name === "get_issue_duplicates") data = args?.issue_id === I ? { data: { duplicate_of: fixtures.duplicate_issue_id, duplicates: [fixtures.duplicate_issue_id] } } : { data: {} };
          else if (name === "get_issue_children") data = { data: [{ id: fixtures.child_issue_id }] };
          else if (name === "get_issue_duplicates") data = { data: { duplicate_of: fixtures.duplicate_issue_id, duplicates: [fixtures.duplicate_issue_id] } };
          else data = { data: { id: args?.resource_id ?? I } };
          return reply({ content: [{ type: "text", text: JSON.stringify(data) }] });
        }
        return reply({});
      }
      const send = payload => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(payload)); };
      const path = req.url.split("?")[0];
      if (path.startsWith("/api/v1/diagnostics")) return send({ configured: true, upstream: { account: { status: "PASS" }, projects: { status: "PASS" } } });
      if (path.endsWith("/progress")) return send({ data: { id: P, percent: 50 } });
      if (path.startsWith("/api/v1/projects/")) return send({ data: { id: P } });
      if (path.startsWith("/api/v1/projects")) return send({ data: [{ id: P }] });
      if (path.startsWith("/api/v1/issues") && req.url.includes("delivery=reference")) return send({ resource: { url: "/api/v1/resources/abc.json" } });
      if (path.startsWith("/api/v1/resources/")) return send({ data: [] });
      if (path === `/api/v1/issues/${I}`) return send({ data: { id: I } });
      if (path === `/api/v1/issues/${I}/duplicates`) return send({ data: { duplicate_of: fixtures.duplicate_issue_id, duplicates: [fixtures.duplicate_issue_id] } });
      if (path.startsWith(`/api/v1/issues/${I}/children`)) return send({ data: [{ id: fixtures.child_issue_id }] });
      if (path === `/api/v1/issues/${I}/duplicates`) return send({ data: { duplicate_of: fixtures.duplicate_issue_id, duplicates: [fixtures.duplicate_issue_id] } });
      if (path.startsWith(`/api/v1/issues/${I}/children`)) return send({ data: [{ id: fixtures.child_issue_id }] });
      if (req.url.includes("limit=1") && req.url.includes("offset=1")) return send({ data: { items: [] } });
      if (path.startsWith("/api/v1/issues")) return send({ data: { items: [{ id: I, identifier: "ABC-1", status: "open" }] } });
      if (["/api/v1/agents", "/api/v1/skills", "/api/v1/workflows", "/api/v1/runtimes", "/api/v1/squads", "/api/v1/issue-statuses"].some(entry => path === entry)) return send({ data: [] });
      if (path.startsWith("/api/v1/agents")) return send({ data: { id: fixtures.agent_id } });
      if (path.startsWith("/api/v1/skills")) return send({ data: { id: fixtures.skill_id } });
      if (path.startsWith("/api/v1/issue-workflows")) return send({ data: { id: fixtures.workflow_id } });
      if (path.startsWith("/api/v1/squads")) return send({ data: { id: fixtures.squad_id } });
      return send({ data: { id: I } });
    });
  });
  return new Promise(resolve => server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port })));
}

test("matrix runner executes all rows against a mock gateway", async () => {
  const { server, port } = await startMock();
  const dir = mkdtempSync(join(tmpdir(), "matrix-"));
  const output = join(dir, "results.json");
  try {
    const result = await new Promise(resolve => {
      const child = spawn(process.execPath, ["scripts/qualify-matrix.mjs"], {
        env: { ...process.env, QUALIFICATION_BASE_URL: `http://127.0.0.1:${port}`, QUALIFICATION_TOKEN: "a".repeat(64), QUALIFICATION_FIXTURES: JSON.stringify(fixtures), QUALIFICATION_OUTPUT: output, QUALIFICATION_SEMANTIC: "0" },
      });
      let stdout = "", stderr = "";
      child.stdout.on("data", chunk => (stdout += chunk));
      child.stderr.on("data", chunk => (stderr += chunk));
      child.on("close", status => resolve({ status, stdout, stderr }));
    });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const summary = JSON.parse(read(output, "utf8"));
    assert.equal(summary.rows, 43);
    assert.equal(summary.pass, 43, JSON.stringify(summary.results.filter(row => row.status !== "PASS")));
    assert.ok(summary.results.every(row => row.checks.length > 0 && row.checks.every(check => check.status === "PASS")));
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
