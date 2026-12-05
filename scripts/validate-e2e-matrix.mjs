#!/usr/bin/env node
import { readFileSync } from "node:fs";

const read = path => readFileSync(path, "utf8");
const operations = [...read("src/core.js").matchAll(/^  ([a-z][a-z0-9_]*):/gm)].map(match => match[1]);
const inventory = new Set(
  read("docs/audit/02_Official_Capability_Inventory.tsv").split(/\r?\n/).slice(1).map(line => line.split("\t")[0]).filter(Boolean)
);
const lines = read("docs/audit/11_E2E_Qualification_Matrix.tsv").trim().split(/\r?\n/);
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
for (const row of rows) {
  if (ids.has(row.matrix_id)) errors.push(`duplicate matrix_id ${row.matrix_id}`);
  ids.add(row.matrix_id);
  if (tools.has(row.tool)) errors.push(`duplicate tool ${row.tool}`);
  tools.add(row.tool);
  if (!allowedVerdicts.has(row.verdict)) errors.push(`${row.matrix_id}: invalid verdict ${row.verdict}`);
  if (!allowedCi.has(row.ci_evidence)) errors.push(`${row.matrix_id}: invalid ci_evidence ${row.ci_evidence}`);
  for (const id of row.capability_ids.split(",").filter(Boolean)) {
    if (id !== "REFERENCE_DELIVERY" && !inventory.has(id)) errors.push(`${row.matrix_id}: unknown capability ${id}`);
  }
  if (row.verdict === "PASS" && (row.live_evidence !== "PASS" || !row.deployment_version || !row.verified_at)) {
    errors.push(`${row.matrix_id}: PASS requires live_evidence, deployment_version and verified_at`);
  }
  if (/mul_[A-Za-z0-9_-]{8,}|Bearer\s+[A-Za-z0-9._-]+|sk-[A-Za-z0-9]{8,}/.test(Object.values(row).join("\t"))) {
    errors.push(`${row.matrix_id}: secret-like value in matrix`);
  }
}
for (const operation of operations) {
  if (!tools.has(operation)) errors.push(`operation ${operation} has no E2E matrix row`);
}
for (const tool of ["fetch_resource", "diagnostics"]) {
  if (!tools.has(tool)) errors.push(`tool ${tool} has no E2E matrix row`);
}
if (errors.length) {
  for (const error of errors) console.error(`E2E_MATRIX_FAIL ${error}`);
  process.exit(1);
}
console.log(`E2E_MATRIX_PASS rows=${rows.length} operations=${operations.length} live=PENDING_OWNER_RUNTIME`);
