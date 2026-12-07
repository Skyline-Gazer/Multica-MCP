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
  const threads = mode === "unresolved" ? [{ isResolved: false, path: "src/a.js", line: 1 }] : [{ isResolved: true, path: "src/a.js", line: 1 }];
  const statuses = mode === "missing" ? [] : mode === "skipped" ? [status("pending")] : mode === "wrong-target" ? [status("success", "https://app.devin.ai/review/o/r/pull/2")] : mode === "wrong-repo" ? [status("success", "https://app.devin.ai/review/x/y/pull/1")] : [status("success")];
  const late = mode === "thread-race" ? [{ isResolved: false, path: "src/b.js", line: 2 }] : threads;
  writeFileSync(join(dir, "pr.json"), JSON.stringify({ head: { sha: mode === "stale" ? OTHER : SHA } }));
  writeFileSync(join(dir, "threads.json"), JSON.stringify({ data: { repository: { pullRequest: { reviewThreads: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: threads } } } } }));
  writeFileSync(join(dir, "threads-late.json"), JSON.stringify({ data: { repository: { pullRequest: { reviewThreads: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: late } } } } }));
  writeFileSync(join(dir, "statuses.json"), JSON.stringify([statuses]));
  const gh = join(dir, "gh");
  writeFileSync(gh, `#!/bin/sh\ncase "$*" in\n  *graphql*)\n    if [ -f "${dir}/count" ]; then cat "${dir}/threads-late.json"; else touch "${dir}/count"; cat "${dir}/threads.json"; fi ;;\n  *statuses*) cat "${dir}/statuses.json" ;;\n  *pulls/1*) cat "${dir}/pr.json" ;;\n  *) echo '{}' ;;\nesac\n`);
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
      GITHUB_REPOSITORY: "o/r",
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
});

test("advisory review states never decide closure", () => {
  for (const mode of ["missing", "skipped", "wrong-target", "wrong-repo"]) {
    const result = run(mode);
    assert.equal(result.status, 0, `${mode}: ${result.stdout}${result.stderr}`);
    assert.match(result.stdout, /REVIEW_ADVISORY Devin Review=/);
  }
});

test("review closure rejects stale heads, unresolved threads and thread races", () => {
  for (const [mode, pattern] of [
    ["stale", /review evidence is stale/],
    ["unresolved", /unresolved review thread/],
    ["thread-race", /opened while checks were running/],
  ]) {
    const result = run(mode);
    assert.equal(result.status, 1, `${mode}: ${result.stdout}`);
    assert.match(result.stdout, pattern);
  }
});
