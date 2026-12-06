import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

test("E2E qualification matrix covers every operation and fails closed", () => {
  const result = spawnSync(process.execPath, ["scripts/validate-e2e-matrix.mjs"], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /E2E_MATRIX_PASS/);
  assert.match(result.stdout, /live=PENDING_OWNER_RUNTIME/);
});
