#!/usr/bin/env node
// Final qualification gate. Validates the four evidence artifacts from one run
// as a single record; exit code 0 only when every required case is PASS.
// Usage: node scripts/qualify-aggregate.mjs <evidence-dir>
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { readMatrix, validateEvidence } from "./lib/qualification.mjs";

const dir = process.argv[2] ?? ".";
const sha = process.env.QUALIFICATION_EXPECTED_SHA || null;
const runAttempt = process.env.QUALIFICATION_EXPECTED_RUN_ATTEMPT ? Number(process.env.QUALIFICATION_EXPECTED_RUN_ATTEMPT) : null;
const output = process.env.QUALIFICATION_AGGREGATE_OUTPUT ?? "qualification-aggregate.json";
const names = ["qualification-results.json", "qualification-negative.json", "controlled-negative.json", "expired-reference.json"];
let jobs = null;
try { jobs = JSON.parse(process.env.QUALIFICATION_JOB_RESULTS ?? "null"); } catch { jobs = { parse_error: "invalid QUALIFICATION_JOB_RESULTS" }; }

// Artifacts may be flat or nested one level (actions/download-artifact layout).
// A missing download directory is a missing-evidence problem, not a crash.
// Every copy is returned so a direct and a nested duplicate are both detected.
function locate(name) {
  if (!existsSync(dir)) return [];
  const found = [];
  const direct = join(dir, name);
  if (existsSync(direct) && statSync(direct).isFile()) found.push(direct);
  for (const entry of readdirSync(dir)) {
    const nested = join(dir, entry, name);
    if (existsSync(nested) && statSync(nested).isFile()) found.push(nested);
  }
  return found;
}
const load = name => {
  const found = locate(name);
  if (found.length !== 1) return { missing: found.length === 0 ? "missing" : "duplicate" };
  try { return { value: JSON.parse(readFileSync(found[0], "utf8")) }; } catch { return { missing: "invalid JSON" }; }
};
const loaded = Object.fromEntries(names.map(name => [name, load(name)]));

let verdict;
try {
  const matrix = readMatrix(readFileSync("docs/audit/11_E2E_Qualification_Matrix.tsv", "utf8"));
  verdict = validateEvidence({
    matrix,
    sha,
    runAttempt: Number.isInteger(runAttempt) && runAttempt > 0 ? runAttempt : null,
    results: loaded["qualification-results.json"].value,
    negative: loaded["qualification-negative.json"].value,
    controlled: loaded["controlled-negative.json"].value,
    expired: loaded["expired-reference.json"].value,
  });
} catch (error) {
  verdict = { status: "FAIL", rest: "0/0", mcp: "0/0", problems: [`aggregate error: ${error.message}`] };
}
for (const [name, entry] of Object.entries(loaded)) if (entry.missing) verdict.problems.unshift(`${name}: ${entry.missing}`);
// A failed or skipped required job is part of the consolidated failure record.
if (jobs && typeof jobs === "object") {
  for (const [job, value] of Object.entries(jobs)) {
    if (value?.result !== "success") verdict.problems.unshift(`job ${job}: ${value?.result ?? "missing"}`);
  }
}
if (verdict.problems.length) verdict.status = "FAIL";
const record = { generated_at: new Date().toISOString(), git_sha: sha, run_attempt: Number.isInteger(runAttempt) && runAttempt > 0 ? runAttempt : null, artifacts: names, ...(jobs ? { jobs } : {}), ...verdict };
mkdirSync(dirname(output), { recursive: true });
const temporary = `${output}.${process.pid}.tmp`;
writeFileSync(temporary, JSON.stringify(record, null, 2) + "\n");
renameSync(temporary, output);
console.log(`QUALIFICATION_AGGREGATE ${record.status} rest=${record.rest} mcp=${record.mcp} problems=${record.problems.length}`);
for (const problem of record.problems) console.error(`  ${problem}`);
process.exit(record.status === "PASS" ? 0 : 1);
