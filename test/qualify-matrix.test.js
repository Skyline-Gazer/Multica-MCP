import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fixtures, startMock } from "./helpers/mock-gateway.js";

const token = "a".repeat(64);

function plan(extra = {}) {
  const dir = mkdtempSync(join(tmpdir(), "matrix-"));
  const output = join(dir, "results.json");
  const result = spawnSync(process.execPath, ["scripts/qualify-matrix.mjs"], {
    encoding: "utf8",
    env: { ...process.env, QUALIFICATION_BASE_URL: "https://multica-mcp-qualification.r7a.workers.dev", QUALIFICATION_TOKEN: token, QUALIFICATION_FIXTURES: JSON.stringify(fixtures), QUALIFICATION_OUTPUT: output, QUALIFICATION_PLAN_ONLY: "1", ...extra },
  });
  return { result, output };
}

test("matrix plan covers all 43 rows and blocks only missing fixtures", () => {
  const { result, output } = plan();
  assert.equal(result.status, 0, result.stderr);
  const summary = JSON.parse(readFileSync(output, "utf8"));
  assert.equal(summary.rows, 43);
  assert.equal(summary.blocked, 0);
  assert.ok(summary.results.every(row => row.status === "PLANNED"));
});

test("matrix plan reports missing fixtures without running", () => {
  const { result, output } = plan({ QUALIFICATION_FIXTURES: "{}" });
  assert.equal(result.status, 0, result.stderr);
  assert.ok(JSON.parse(readFileSync(output, "utf8")).blocked > 0);
});

test("matrix runner rejects plaintext non-loopback gateways", () => {
  const { result } = plan({ QUALIFICATION_BASE_URL: "http://multica-mcp-qualification.r7a.workers.dev", QUALIFICATION_PLAN_ONLY: "0" });
  assert.equal(result.status, 2);
});

test("matrix runner rejects a gateway path prefix", () => {
  const { result } = plan({ QUALIFICATION_BASE_URL: "https://multica-mcp-qualification.r7a.workers.dev/prefix" });
  assert.equal(result.status, 2);
});

test("matrix runner rejects malformed fixture ids", () => {
  const { result } = plan({ QUALIFICATION_FIXTURES: JSON.stringify({ ...fixtures, issue_id: "../projects" }) });
  assert.equal(result.status, 2);
});

test("negative and expired runners reject malformed path fixtures as configuration errors", () => {
  const dir = mkdtempSync(join(tmpdir(), "fixture-"));
  const bad = JSON.stringify({ ...fixtures, issue_id: "../projects" });
  for (const [script, key] of [
    ["scripts/qualify-negative.mjs", "QUALIFICATION_NEGATIVE_OUTPUT"],
    ["scripts/qualify-expired-reference.mjs", "QUALIFICATION_EXPIRED_OUTPUT"],
  ]) {
    const result = spawnSync(process.execPath, [script], {
      encoding: "utf8",
      env: { ...process.env, QUALIFICATION_BASE_URL: "http://127.0.0.1:1", QUALIFICATION_TOKEN: token, QUALIFICATION_FIXTURES: bad, [key]: join(dir, `${key}.json`) },
    });
    assert.equal(result.status, 2, `${script}: ${result.stdout}${result.stderr}`);
    assert.match(result.stderr + result.stdout, /issue_id must be a UUID/);
  }
});

function run(script, port, extra = {}) {
  const dir = mkdtempSync(join(tmpdir(), "runner-"));
  const output = join(dir, "out.json");
  return new Promise(resolve => {
    const child = spawn(process.execPath, [script], {
      env: { ...process.env, QUALIFICATION_BASE_URL: `http://127.0.0.1:${port}`, QUALIFICATION_TOKEN: token, QUALIFICATION_FIXTURES: JSON.stringify(fixtures), QUALIFICATION_OUTPUT: output, QUALIFICATION_EXPIRED_OUTPUT: output, QUALIFICATION_RETRY_PAUSE_MS: "0", ...extra },
    });
    let logs = "";
    child.stdout.on("data", chunk => (logs += chunk));
    child.stderr.on("data", chunk => (logs += chunk));
    child.on("close", status => {
      let summary = null;
      try { summary = JSON.parse(readFileSync(output, "utf8")); } catch {}
      resolve({ status, logs, summary });
    });
  });
}

async function matrix(faults = []) {
  const mock = await startMock(new Set(faults));
  try { return { ...(await run("scripts/qualify-matrix.mjs", mock.port)), log: mock.log }; } finally { await mock.close(); }
}

async function matrixWith(faults = [], extra = {}) {
  const mock = await startMock(new Set(faults));
  try { return { ...(await run("scripts/qualify-matrix.mjs", mock.port, extra)), log: mock.log }; } finally { await mock.close(); }
}
const row = (summary, id) => summary.results.find(r => r.matrix_id === id);
const check = (summary, id, transport) => row(summary, id).checks.find(c => c.transport === transport);

test("matrix runner passes all 43 rows with semantic, TSV and pagination checks executed", async () => {
  const { status, logs, summary, log } = await matrix();
  assert.equal(status, 0, logs);
  assert.equal(summary.pass, 43, JSON.stringify(summary.results.filter(r => r.status !== "PASS")));
  for (const r of summary.results) {
    if (r.transports.includes("REST") && r.transports.includes("MCP")) assert.equal(check(summary, r.matrix_id, "REST/MCP")?.status, "PASS", r.matrix_id);
  }
  assert.equal(check(summary, "E2E-02", "TSV").status, "PASS");
  assert.deepEqual(check(summary, "E2E-02", "PAGINATION").detail, { baseline_count: 5, tail: "EMPTY", completeness: "UNVERIFIED" });
  // The mock enforces session/protocol/Accept, so reaching here proves the client sent them.
  assert.ok(log.some(entry => entry.headers["mcp-session-id"]));
});

const failing = {
  semantic: ["E2E-03", "REST/MCP"],
  url: ["E2E-09", "REST/MCP"],
  cursor: ["E2E-21", "REST/MCP"],
  order: ["E2E-02", "REST/MCP"],
  "child-vanish": ["E2E-37", "REST/MCP"],
  "offset-ignored": ["E2E-02", "PAGINATION"],
  "page0-empty": ["E2E-02", "PAGINATION"],
  "page1-empty": ["E2E-02", "PAGINATION"],
  "page1-oversized": ["E2E-02", "PAGINATION"],
  "page1-repeat": ["E2E-02", "PAGINATION"],
  "invalid-envelope": ["E2E-02", "PAGINATION"],
  "tail-nonempty": ["E2E-02", "PAGINATION"],
  "tsv-header": ["E2E-02", "TSV"],
  "tsv-extra": ["E2E-02", "TSV"],
  "tsv-status": ["E2E-02", "TSV"],
  "tsv-duplicate": ["E2E-02", "TSV"],
  "tsv-null": ["E2E-02", "TSV"],
  "mcp-offset-ignored": ["E2E-02", "PAGINATION"],
};
for (const [fault, [id, transport]] of Object.entries(failing)) {
  test(`matrix runner fails on ${fault}`, async () => {
    const { status, summary } = await matrix([fault]);
    assert.equal(status, 1);
    assert.equal(row(summary, id).status, "FAIL");
    assert.equal(check(summary, id, transport).status, "FAIL", JSON.stringify(row(summary, id).checks));
    assert.equal(summary.fail, 1, JSON.stringify(summary.results.filter(r => r.status !== "PASS").map(r => r.matrix_id)));
  });
}

test("matrix runner accepts a project-scoped page without the fixture issue", async () => {
  const { status, summary } = await matrix(["list-missing-fixture"]);
  assert.equal(status, 0, JSON.stringify(summary));
  assert.equal(row(summary, "E2E-02").status, "PASS");
});

test("matrix runner fails an empty list for a configured issue fixture", async () => {
  const { status, summary } = await matrix(["empty-list"]);
  assert.equal(status, 1, JSON.stringify(summary));
  assert.equal(check(summary, "E2E-02", "REST").status, "FAIL");
  assert.match(check(summary, "E2E-02", "REST").reason, /issue list is empty/);
});

test("matrix runner blocks (not passes) on a persistently moving fixture", async () => {
  const { status, summary } = await matrix(["unstable"]);
  assert.equal(status, 3);
  assert.equal(check(summary, "E2E-03", "REST/MCP").status, "BLOCKED_DATA_CHANGED");
  assert.equal(check(summary, "E2E-03", "REST/MCP").attempts, 3);
});

test("matrix runner retries a one-off fixture change and then passes", async () => {
  const { status, summary } = await matrix(["changed-once"]);
  assert.equal(status, 0, JSON.stringify(row(summary, "E2E-03")));
  assert.equal(check(summary, "E2E-03", "REST/MCP").attempts, 2);
});

test("matrix runner accepts a statusless TSV page using the serializer's actual columns", async () => {
  const { status, summary } = await matrix(["statusless"]);
  assert.equal(status, 0, JSON.stringify(summary));
  assert.equal(check(summary, "E2E-02", "TSV").status, "PASS");
});

test("matrix runner reports a nonempty page after a short baseline as MORE_DATA", async () => {
  const { status, summary } = await matrix(["tail-more"]);
  assert.equal(status, 0, JSON.stringify(summary));
  assert.deepEqual(check(summary, "E2E-02", "PAGINATION").detail, { baseline_count: 5, tail: "NONEMPTY", completeness: "MORE_DATA" });
});

test("matrix runner probes offset 50 for a full baseline and verifies inventory completeness", async () => {
  const extra = { QUALIFICATION_FIXTURES: JSON.stringify({ ...fixtures, issue_count: 50 }) };
  const { status, summary } = await matrixWith(["full-page"], extra);
  assert.equal(status, 0, JSON.stringify(summary));
  assert.deepEqual(check(summary, "E2E-02", "PAGINATION").detail, { baseline_count: 50, tail: "EMPTY", completeness: "VERIFIED_COMPLETE" });
});

test("matrix runner fails when offset 50 repeats the baseline", async () => {
  const extra = { QUALIFICATION_FIXTURES: JSON.stringify({ ...fixtures, issue_count: 50 }) };
  const { status, summary } = await matrixWith(["full-page", "offset-ignored"], extra);
  assert.equal(status, 1);
  assert.equal(check(summary, "E2E-02", "PAGINATION").status, "FAIL");
});

test("matrix runner reports a bounded partial inventory above the page cap", async () => {
  const extra = { QUALIFICATION_FIXTURES: JSON.stringify({ ...fixtures, issue_count: 51 }) };
  const { status, summary } = await matrixWith(["full-page", "tail-more"], extra);
  assert.equal(status, 0, JSON.stringify(summary));
  assert.deepEqual(check(summary, "E2E-02", "PAGINATION").detail, { baseline_count: 50, tail: "NONEMPTY", completeness: "PARTIAL_INVENTORY" });
});

test("matrix runner fails when the page cap contradicts the inventory", async () => {
  const extra = { QUALIFICATION_FIXTURES: JSON.stringify({ ...fixtures, issue_count: 51 }) };
  const { status, summary } = await matrixWith(["full-page"], extra);
  assert.equal(status, 1);
  assert.equal(check(summary, "E2E-02", "PAGINATION").status, "FAIL");
});

test("matrix runner rejects a malformed issue_count", () => {
  for (const value of ["6", 1, 6.5, null, true]) {
    const { result } = plan({ QUALIFICATION_FIXTURES: JSON.stringify({ ...fixtures, issue_count: value }) });
    assert.equal(result.status, 2, JSON.stringify(value));
  }
});

test("matrix runner tolerates reordered unordered relationships", async () => {
  const { status, summary } = await matrix(["child-reorder"]);
  assert.equal(status, 0, JSON.stringify(summary));
  assert.equal(check(summary, "E2E-37", "REST/MCP").status, "PASS");
  assert.equal(check(summary, "E2E-37", "REST/MCP").attempts, 1);
});

test("matrix runner stops at its runtime budget and blocks the remainder", async () => {
  const { status, summary } = await matrixWith([], { QUALIFICATION_MAX_RUNTIME_MS: "1" });
  assert.equal(status, 3);
  assert.ok(summary.blocked > 0);
  assert.ok(summary.results.some(row => row.status === "BLOCKED_TIME_BUDGET"));
});

test("matrix runner blocks a request cut short by the runtime budget instead of failing it", async () => {
  const { status, summary } = await matrixWith(["hang"], { QUALIFICATION_MAX_RUNTIME_MS: "800" });
  assert.equal(status, 3, JSON.stringify(summary));
  assert.equal(summary.fail, 0, JSON.stringify(summary.results.filter(row => row.status === "FAIL")));
  assert.ok(summary.results.some(row => row.status === "BLOCKED_TIME_BUDGET"));
});

test("matrix runner rejects invalid retry timing", async () => {
  const { status } = await matrixWith([], { QUALIFICATION_RETRY_PAUSE_MS: "-1" });
  assert.equal(status, 2);
});

test("matrix runner blocks (not fails) on a persistently flapping tail page", async () => {
  const { status, summary } = await matrix(["tail-flap"]);
  assert.equal(status, 3);
  assert.equal(check(summary, "E2E-02", "PAGINATION").status, "BLOCKED_DATA_CHANGED");
  assert.equal(check(summary, "E2E-02", "PAGINATION").attempts, 3);
});

test("matrix runner fails when the MCP transport ignores a nonzero offset", async () => {
  const { status, summary } = await matrix(["mcp-offset-ignored"]);
  assert.equal(status, 1);
  assert.match(check(summary, "E2E-02", "PAGINATION").reason, /MCP offset page/);
});

test("matrix runner reports the exact oversized-page condition", async () => {
  const { status, summary } = await matrix(["page1-oversized"]);
  assert.equal(status, 1);
  assert.match(check(summary, "E2E-02", "PAGINATION").reason, /exceeds limit 1/);
});


test("matrix runner blocks pagination for unstable lists and single-issue fixtures", async () => {
  for (const [fault, expected] of [["list-unstable", "BLOCKED_DATA_CHANGED"], ["single-issue", "BLOCKED_FIXTURE"]]) {
    const { status, summary } = await matrix([fault]);
    assert.equal(status, 3, fault);
    assert.equal(check(summary, "E2E-02", "PAGINATION").status, expected, fault);
  }
});

test("matrix runner fails when the initialized notification is rejected", async () => {
  const { status, summary } = await matrix(["notification-reject"]);
  assert.equal(status, 1);
  assert.ok(summary.results.filter(r => r.transports.includes("MCP")).every(r => r.status === "FAIL"));
});

// ---------- NEG-09 runner ----------

async function expired(options, extra = {}) {
  const mock = await startMock(new Set(options.faults ?? []), options);
  try { return await run("scripts/qualify-expired-reference.mjs", mock.port, { QUALIFICATION_EXPIRY_GRACE_MS: "50", ...extra }); } finally { await mock.close(); }
}

test("expired-reference runner verifies redemption then expired_reference on REST and MCP over SSE", async () => {
  const { status, logs, summary } = await expired({ ttlMs: 1000 });
  assert.equal(status, 0, logs);
  assert.equal(summary.status, "PASS");
  assert.deepEqual(summary.pre_expiry, { rest: 200, mcp: "redeemed" });
  assert.deepEqual(summary.post_expiry, { rest: 410, rest_error: "expired_reference", mcp_is_error: true, mcp_error: "expired_reference" });
  assert.ok(!JSON.stringify(summary).includes("/api/v1/resources/"), "no signed URL in evidence");
});

test("expired-reference runner rejects a different error classification", async () => {
  const { status, summary } = await expired({ ttlMs: 1000, expiredCode: "invalid_reference" });
  assert.equal(status, 1);
  assert.match(summary.reason, /post-expiry REST/);
});

test("expired-reference runner isolates MCP error classification", async () => {
  const { status, summary } = await expired({ ttlMs: 1000, mcpExpiredCode: "invalid_reference" });
  assert.equal(status, 1);
  assert.match(summary.reason, /post-expiry MCP/);
  assert.doesNotMatch(summary.reason, /post-expiry REST/);
});

test("expired-reference runner fails when the notification is rejected", async () => {
  const { status, summary } = await expired({ ttlMs: 1000, faults: ["notification-reject"] });
  assert.equal(status, 1);
  assert.match(summary.reason, /^http: .*notification/);
});

test("expired-reference runner refuses waits beyond its bound", async () => {
  const { status, summary } = await expired({ ttlMs: 60000 }, { QUALIFICATION_MAX_WAIT_MS: "1000" });
  assert.equal(status, 1);
  assert.match(summary.reason, /exceeds bound/);
});

test("expired-reference runner rejects an empty REST redemption", async () => {
  const { status, summary } = await expired({ ttlMs: 1000, faults: ["empty-redemption"] });
  assert.equal(status, 1);
  assert.match(summary.reason, /REST redemption returned an empty collection/);
});

test("expired-reference runner rejects an MCP redemption without data", async () => {
  const { status, summary } = await expired({ ttlMs: 1000, faults: ["mcp-empty-redemption"] });
  assert.equal(status, 1);
  assert.match(summary.reason, /MCP redemption returned an empty collection/);
});

test("expired-reference runner rejects an arbitrary success envelope", async () => {
  const { status, summary } = await expired({ ttlMs: 1000, faults: ["arbitrary-success"] });
  assert.equal(status, 1);
  assert.match(summary.reason, /REST redemption returned no data/);
});

test("expired-reference runner rejects negative timing configuration", async () => {
  for (const [key, value] of [["QUALIFICATION_EXPIRY_GRACE_MS", "-1"], ["QUALIFICATION_MAX_WAIT_MS", "-1"]]) {
    const { status, summary } = await expired({ ttlMs: 1000 }, { [key]: value });
    assert.equal(status, 2, key);
    assert.match(summary.reason, /invalid timing configuration/);
  }
});
