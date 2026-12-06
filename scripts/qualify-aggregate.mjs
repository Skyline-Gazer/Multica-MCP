#!/usr/bin/env node
// Final qualification gate. Validates the four evidence artifacts from one run
// as a single record; exit code 0 only when every required case is PASS.
// Usage: node scripts/qualify-aggregate.mjs <evidence-dir>
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readMatrix, validateEvidence } from "./lib/qualification.mjs";

const dir = process.argv[2] ?? ".";
const sha = process.env.QUALIFICATION_EXPECTED_SHA || null;
const names = ["qualification-results.json", "qualification-negative.json", "controlled-negative.json", "expired-reference.json"];

// Artifacts may be flat or nested one level (actions/download-artifact layout).
function locate(name) {
  const direct = join(dir, name);
  if (existsSync(direct)) return [direct];
  return readdirSync(dir).map(entry => join(dir, entry, name)).filter(path => existsSync(path) && statSync(path).isFile());
}
const load = name => {
  const found = locate(name);
  if (found.length !== 1) return { missing: found.length === 0 ? "missing" : "duplicate" };
  try { return { value: JSON.parse(readFileSync(found[0], "utf8")) }; } catch { return { missing: "invalid JSON" }; }
};
const loaded = Object.fromEntries(names.map(name => [name, load(name)]));
const matrix = readMatrix(readFileSync("docs/audit/11_E2E_Qualification_Matrix.tsv", "utf8"));
const verdict = validateEvidence({
  matrix,
  sha,
  results: loaded["qualification-results.json"].value,
  negative: loaded["qualification-negative.json"].value,
  controlled: loaded["controlled-negative.json"].value,
  expired: loaded["expired-reference.json"].value,
});
for (const [name, entry] of Object.entries(loaded)) if (entry.missing) verdict.problems.unshift(`${name}: ${entry.missing}`);
if (verdict.problems.length) verdict.status = "FAIL";
const record = { generated_at: new Date().toISOString(), git_sha: sha, artifacts: names, ...verdict };
writeFileSync(process.env.QUALIFICATION_AGGREGATE_OUTPUT ?? "qualification-aggregate.json", JSON.stringify(record, null, 2) + "\n");
console.log(`QUALIFICATION_AGGREGATE ${record.status} rest=${record.rest} mcp=${record.mcp} problems=${record.problems.length}`);
for (const problem of record.problems) console.error(`  ${problem}`);
process.exit(record.status === "PASS" ? 0 : 1);
