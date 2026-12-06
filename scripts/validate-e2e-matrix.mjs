#!/usr/bin/env node
import { existsSync, readFileSync } from "node:fs";

const read = path => readFileSync(path, "utf8");
const routeKey = path => path.replace(/^\/api\/v1/, "").replace(/\{[^}]+\}/g, "{id}").replace(/\?.*$/, "");
const operations = [...read("src/core.js").matchAll(/^  ([a-z][a-z0-9_]*):/gm)].map(match => match[1]);
const routeEntries = [...read("src/rest.js").matchAll(/\{path:"([^"]+)", operation:"([^"]+)"/g)].map(match => ({ route: routeKey(match[1]), operation: match[2] }));
const routes = new Set(routeEntries.map(entry => entry.route));
const inventory = new Set(
  read("docs/audit/02_Official_Capability_Inventory.tsv").split(/\r?\n/).slice(1).map(line => line.split("\t")[0]).filter(Boolean)
);
const lines = read("docs/audit/11_E2E_Qualification_Matrix.tsv").replace(/(?:\r?\n)+$/, "").split(/\r?\n/);
const header = lines.shift().split("\t");
const rows = lines.map((line, index) => {
  const values = line.split("\t");
  if (values.length !== header.length) throw new Error(`row ${index + 2}: expected ${header.length} columns`);
  return Object.fromEntries(header.map((key, i) => [key, values[i]]));
});
const errors = [];
const ids = new Set();
const tools = new Set();
const allowedVerdicts = new Set(["PASS", "FAIL", "BLOCKED", "DEFERRED_OWNER_RUNTIME_CONFIGURATION", "NOT_VERIFIED"]);
const allowedCi = new Set(["MOCK_COVERED", "TOOL_REGISTERED_ONLY", "PARTIAL", "NOT_COVERED"]);
const allowedLive = new Set(["NOT_VERIFIED", "PASS", "FAIL", "BLOCKED", "PARTIAL"]);
const implemented = new Set(
  read("docs/audit/06_Final_Alignment_Matrix.tsv").split(/\r?\n/).slice(1).map(line => line.split("\t")).filter(cells => cells[18] === "YES").map(cells => cells[0])
);
const matrixCapabilities = new Set();
for (const [index, row] of rows.entries()) {
  const rowLabel = String(row.matrix_id ?? "").replace(/mul_[A-Za-z0-9_-]{8,}|Bearer\s+[A-Za-z0-9._-]+|sk-[A-Za-z0-9]{8,}|\b[0-9a-fA-F]{16,}\b/g, "<redacted>");
  if (ids.has(row.matrix_id)) errors.push(`duplicate matrix_id ${rowLabel}`);
  ids.add(row.matrix_id);
  if (tools.has(row.tool)) errors.push(`duplicate tool ${row.tool}`);
  tools.add(row.tool);
  if (!allowedVerdicts.has(row.verdict)) errors.push(`${rowLabel}: invalid verdict ${row.verdict}`);
  if (!allowedCi.has(row.ci_evidence)) errors.push(`${rowLabel}: invalid ci_evidence ${row.ci_evidence}`);
  if (!allowedLive.has(row.live_evidence)) errors.push(`${rowLabel}: invalid live_evidence ${row.live_evidence}`);
  for (const id of row.capability_ids.split(",").filter(Boolean)) {
    if (id !== "REFERENCE_DELIVERY") matrixCapabilities.add(id);
    if (id !== "REFERENCE_DELIVERY" && !inventory.has(id)) errors.push(`${rowLabel}: unknown capability ${id}`);
  }
  if (row.verdict === "PASS" && (row.live_evidence !== "PASS" || !row.deployment_version || !row.verified_at)) {
    errors.push(`${rowLabel}: PASS requires live_evidence, deployment_version and verified_at`);
  }
  if (row.live_evidence === "PASS") {
    if (row.verdict !== "PASS") errors.push(`${rowLabel}: live_evidence PASS requires verdict PASS`);
    const runUrl = (row.live_run_url ?? "").match(/^https:\/\/github\.com\/([A-Za-z0-9-]+\/[A-Za-z0-9_.-]+)\/actions\/runs\/\d+$/);
    if (runUrl?.[1].toLowerCase() !== "skyline-gazer/multica-mcp") errors.push(`${rowLabel}: live_evidence PASS requires this repository's workflow run URL`);
  }
  if (row.ci_evidence === "MOCK_COVERED" && (!row.test_ref || !existsSync(row.test_ref))) {
    errors.push(`${rowLabel}: MOCK_COVERED requires an existing test_ref`);
  }
  const placeholders = row.route.match(/\{[^}]*\}/g) ?? [];
  if (placeholders.some(value => !/^\{[a-z_]+\}$/.test(value)) || /[{}]/.test(row.route.replace(/\{[a-z_]+\}/g, ""))) {
    errors.push(`${rowLabel}: invalid route placeholder`);
  }
  if (!row.route.startsWith("/api/v1/")) errors.push(`${rowLabel}: route must start with /api/v1`);
  if (row.route.includes("?") && row.tool !== "diagnostics") errors.push(`${rowLabel}: only diagnostics may carry a query`);
  const matrixRoute = routeKey(row.route);
  if (row.tool === "fetch_resource") {
    if (row.route !== "/api/v1/resources/{reference}") errors.push(`${rowLabel}: fetch_resource must use /api/v1/resources/{reference}`);
  } else if (row.tool === "diagnostics") {
    if (row.route !== "/api/v1/diagnostics?probe=upstream") errors.push(`${rowLabel}: diagnostics must use /api/v1/diagnostics?probe=upstream`);
  } else {
    const expected = routeEntries.filter(entry => entry.operation === row.tool).map(entry => entry.route);
    if (!expected.includes(matrixRoute)) errors.push(`${rowLabel}: route ${row.route} is not registered for ${row.tool}`);
  }
  if (/mul_[A-Za-z0-9_-]{8,}|Bearer\s+[A-Za-z0-9._-]+|sk-[A-Za-z0-9]{8,}|\b[0-9a-fA-F]{64}\b/.test(Object.values(row).join("\t"))) {
    errors.push(`${rowLabel}: secret-like value in matrix`);
  }
}
for (const capability of implemented) {
  if (!matrixCapabilities.has(capability)) errors.push(`implemented capability ${capability} has no E2E matrix row`);
}
for (const capability of matrixCapabilities) {
  if (!implemented.has(capability)) errors.push(`stale matrix capability ${capability}`);
}
for (const operation of operations) {
  if (!tools.has(operation)) errors.push(`operation ${operation} has no E2E matrix row`);
}
for (const tool of ["fetch_resource", "diagnostics"]) {
  if (!tools.has(tool)) errors.push(`tool ${tool} has no E2E matrix row`);
}
for (const tool of tools) {
  if (tool !== "fetch_resource" && tool !== "diagnostics" && !operations.includes(tool)) errors.push(`stale matrix tool ${tool}`);
}
if (errors.length) {
  for (const error of errors) console.error(`E2E_MATRIX_FAIL ${error}`);
  process.exit(1);
}
console.log(`E2E_MATRIX_PASS rows=${rows.length} operations=${operations.length} live=PENDING_OWNER_RUNTIME`);
