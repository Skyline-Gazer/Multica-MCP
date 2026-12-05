import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

const run = (env, mode = "branch-route") => spawnSync(process.execPath, ["scripts/governance-check.mjs", mode], {
  encoding: "utf8",
  env: { ...process.env, ...env },
});

test("main only accepts this repository's dev branch", () => {
  const denied = run({ GITHUB_REPOSITORY: "o/r", BASE_REF: "main", HEAD_REF: "feature/x", HEAD_REPO: "o/r" });
  assert.equal(denied.status, 1);
  assert.match(denied.stdout, /main only accepts/);

  const allowed = run({ GITHUB_REPOSITORY: "o/r", BASE_REF: "main", HEAD_REF: "dev", HEAD_REPO: "o/r" });
  assert.equal(allowed.status, 0);
  assert.match(allowed.stdout, /GOVERNANCE_PASS/);

  const featureBase = run({ GITHUB_REPOSITORY: "o/r", BASE_REF: "dev", HEAD_REF: "feature/x", HEAD_REPO: "o/r" });
  assert.equal(featureBase.status, 0);
});

test("unknown mode fails closed", () => {
  const result = run({ GITHUB_REPOSITORY: "o/r", BASE_REF: "dev", HEAD_REF: "feature/x", HEAD_REPO: "o/r" }, "typo");
  assert.equal(result.status, 1);
  assert.match(result.stdout, /unsupported mode/);
});
