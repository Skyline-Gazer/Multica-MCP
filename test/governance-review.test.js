import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SHA = "1".repeat(40);
const OTHER = "2".repeat(40);

function fixture(mode) {
  const dir = mkdtempSync(join(tmpdir(), "gov-"));
  const status = (state, target = "https://app.devin.ai/review/o/r/pull/1") => ({ context: "Devin Review", state, target_url: target });
  const check = (name, conclusion, number = 1) => ({
    name,
    status: conclusion === "pending" ? "in_progress" : "completed",
    conclusion: conclusion === "pending" ? null : conclusion,
    pull_requests: [{ number }],
    details_url: `https://example.test/pull/${number}`,
  });
  const threads = mode === "unresolved" ? [{ isResolved: false, path: "src/a.js", line: 1 }] : [{ isResolved: true, path: "src/a.js", line: 1 }];
  const statuses = mode === "missing" ? [] : mode === "pending" ? [status("pending")] : mode === "wrong-target" ? [status("success", "https://app.devin.ai/review/o/r/pull/2")] : mode === "wrong-repo" ? [status("success", "https://app.devin.ai/review/x/y/pull/1")] : mode === "host-mismatch" ? [status("success", "https://evil.example/o/r/pull/1")] : mode === "status-history" ? [status("success"), status("pending")] : mode === "case-mismatch" ? [status("success", "https://app.devin.ai/review/o/r/pull/1")] : [status("success")];
  const checkRuns = mode === "missing" ? [] : [
    mode === "conflicting-pr"
      ? { name: "Sourcery review", status: "completed", conclusion: "success", pull_requests: [{ number: 2 }], details_url: "https://github.com/o/r/pull/1" }
      : check("Sourcery review", "success", mode === "wrong-check-pr" ? 2 : 1),
    check("CodeRabbit", "skipped"),
  ];
  const late = mode === "thread-race" ? [{ isResolved: false, path: "src/b.js", line: 2 }] : threads;
  writeFileSync(join(dir, "pr.json"), JSON.stringify({ head: { sha: mode === "stale" ? OTHER : SHA } }));
  writeFileSync(join(dir, "pr-late.json"), JSON.stringify({ head: { sha: OTHER } }));
  writeFileSync(join(dir, "threads.json"), JSON.stringify({ data: { repository: { pullRequest: { reviewThreads: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: threads } } } } }));
  writeFileSync(join(dir, "threads-late.json"), JSON.stringify({ data: { repository: { pullRequest: { reviewThreads: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: late } } } } }));
  const encode = (values, pretty) => values.map(value => JSON.stringify(value, null, pretty ? 2 : 0)).join("\n");
  // Deliberately malformed streams prove the parser fails closed.
  const rawStatuses = mode === "truncated"
    ? '{"context":"Devin Review","state":"success"}\n{"context":'
    : mode === "non-json" ? "not json" : null;
  writeFileSync(join(dir, "statuses.jsonl"), rawStatuses ?? encode(statuses, mode === "multiline"));
  writeFileSync(join(dir, "check-runs.jsonl"), encode(checkRuns, mode === "multiline"));
  const gh = join(dir, "gh");
  // The fake gh rejects --slurp and validates the exact value following
  // --jq/-q. A substring match would let a wrong filter (for example
  // ".[] | .state") pass with pre-filtered fixtures. Only shell built-ins are
  // used, so the fake does not depend on jq or grep.
  const requireJq = expected => `
    paginate=0; jq=""; prev=""
    for a in "$@"; do
      [ "$a" = "--paginate" ] && paginate=1
      case "$prev" in --jq|-q) jq="$a" ;; esac
      prev="$a"
    done
    [ "$paginate" = 1 ] || { echo 'missing --paginate' >&2; exit 1; }
    [ "$jq" = '${expected}' ] || { echo "wrong jq filter: $jq" >&2; exit 1; }
  `;
  writeFileSync(gh, `#!/bin/sh
case "$*" in
  *--slurp*) echo 'unknown flag: --slurp' >&2; exit 1 ;;
  *graphql*)
    if [ -f "${dir}/count" ]; then cat "${dir}/threads-late.json"; else touch "${dir}/count"; cat "${dir}/threads.json"; fi ;;
  *statuses*)
    if [ "${mode}" = "api-error" ]; then echo 'api unavailable' >&2; exit 1; fi
    ${requireJq(".[]")}
    cat "${dir}/statuses.jsonl" ;;
  *check-runs*)
    if [ "${mode}" = "api-error" ]; then echo 'api unavailable' >&2; exit 1; fi
    ${requireJq(".check_runs[]?")}
    cat "${dir}/check-runs.jsonl" ;;
  *pulls/1*)
    if [ "${mode}" = "head-race" ]; then
      if [ -f "${dir}/prcount" ]; then cat "${dir}/pr-late.json"; else touch "${dir}/prcount"; cat "${dir}/pr.json"; fi
    else cat "${dir}/pr.json"; fi ;;
  *) echo '{}' ;;
esac
`);
  chmodSync(gh, 0o755);
  return dir;
}

function run(mode) {
  const dir = fixture(mode);
  return spawnSync(process.execPath, ["scripts/governance-check.mjs", "review-closure"], {
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${dir}:${process.env.PATH}`,
      GITHUB_REPOSITORY: mode === "case-mismatch" ? "O/R" : "o/r",
      PR_NUMBER: "1",
      BASE_REF: "dev",
      HEAD_REF: "feature/x",
      HEAD_REPO: "o/r",
      HEAD_SHA: SHA,
      GITHUB_TOKEN: "test",
    },
  });
}

test("review closure accepts a current head with resolved threads and reports advisory reviews", () => {
  const result = run("success");
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /GOVERNANCE_PASS/);
  assert.match(result.stdout, /REVIEW_ADVISORY Devin Review=success/);
  assert.match(result.stdout, /REVIEW_ADVISORY Sourcery review=success/);
  assert.match(result.stdout, /REVIEW_ADVISORY CodeRabbit=skipped/);
});

test("advisory review states never decide closure and are reported accurately", () => {
  for (const [mode, expected] of [
    ["pending", "Devin Review=pending"],
    ["missing", "Devin Review=missing"],
    ["wrong-target", "Devin Review=unattributed"],
    ["wrong-repo", "Devin Review=unattributed"],
    ["host-mismatch", "Devin Review=unattributed"],
    ["wrong-check-pr", "Sourcery review=unattributed"],
    ["conflicting-pr", "Sourcery review=unattributed"],
  ]) {
    const result = run(mode);
    assert.equal(result.status, 0, `${mode}: ${result.stdout}${result.stderr}`);
    assert.match(result.stdout, new RegExp(`REVIEW_ADVISORY ${expected}`), mode);
  }
});

test("advisory attribution is case-insensitive for repository paths", () => {
  const result = run("case-mismatch");
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /REVIEW_ADVISORY Devin Review=success/);
});

test("the newest commit status wins over an older pending status", () => {
  const result = run("status-history");
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /REVIEW_ADVISORY Devin Review=success/);
});

test("multi-line JSON output is parsed for every advisory source", () => {
  const result = run("multiline");
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /REVIEW_ADVISORY Devin Review=success/);
  assert.match(result.stdout, /REVIEW_ADVISORY Sourcery review=success/);
  assert.match(result.stdout, /REVIEW_ADVISORY CodeRabbit=skipped/);
});

test("incomplete or non-JSON advisory output fails closed as unavailable", () => {
  for (const mode of ["truncated", "non-json"]) {
    const result = run(mode);
    assert.equal(result.status, 0, `${mode}: ${result.stdout}${result.stderr}`);
    assert.match(result.stdout, /REVIEW_ADVISORY Devin Review=unavailable/, mode);
    assert.match(result.stdout, /GOVERNANCE_PASS/, mode);
  }
});

test("advisory API failures are reported without stopping structural checks", () => {
  const result = run("api-error");
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /REVIEW_ADVISORY Devin Review=unavailable/);
  assert.match(result.stdout, /GOVERNANCE_PASS/);
});

test("review closure rejects stale heads, unresolved threads and thread races", () => {
  for (const [mode, pattern] of [
    ["stale", /review evidence is stale/],
    ["head-race", /PR head advanced while governance checks were running/],
    ["unresolved", /unresolved review thread/],
    ["thread-race", /opened while checks were running/],
  ]) {
    const result = run(mode);
    assert.equal(result.status, 1, `${mode}: ${result.stdout}`);
    assert.match(result.stdout, pattern);
  }
});
