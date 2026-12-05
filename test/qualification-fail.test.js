import test from "node:test";
import assert from "node:assert/strict";
test("intentional qualification failure",()=>{assert.fail("intentional");});
