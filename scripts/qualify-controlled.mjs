#!/usr/bin/env node
// Controlled workerd/runtime negatives. No external network and no production bindings.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync, writeFileSync } from "node:fs";

const require = createRequire(import.meta.url);
const fromWrangler = createRequire(require.resolve("wrangler"));
const { Miniflare, Response: MFResponse } = fromWrangler("miniflare");
const Reply = MFResponse ?? Response;
const cfg = JSON.parse(readFileSync("wrangler.jsonc", "utf8"));
const P = "11111111-1111-4111-8111-111111111111";
const I = "33333333-3333-4333-8333-333333333333";
const key = "a".repeat(64);
const bindings = { MULTICA_PAT: "mul_test_dummy_only", MULTICA_WORKSPACE_ID: "thebe-vz32", MULTICA_PROJECT_ID: P, MCP_ACCESS_TOKEN: key };
const modules = Object.fromEntries(["scripts/runtime-worker.mjs", "src/core.js", "src/rest.js", "src/delivery.js"].map(path => [path, { type: "esm", contents: readFileSync(path, "utf8") }]));

function runtime(env, handler) {
  return new Miniflare({ workers: [{ config: {
    name: "controlled-negative",
    compatibilityDate: cfg.compatibility_date,
    compatibilityFlags: cfg.compatibility_flags,
    manifest: { mainModule: "scripts/runtime-worker.mjs", modulesRoot: process.cwd(), modules },
    env: Object.fromEntries(Object.entries(env).map(([k, value]) => [k, { type: "text", value }])),
  }, dev: { outboundService: { type: "fetcher", handler } } }] });
}

const results = [];
async function runCase(id, name, env, handler, request) {
  const mf = runtime(env, handler);
  try {
    const response = await mf.dispatchFetch("https://gateway.test" + request.path, { headers: { authorization: "Bearer " + key, ...(request.headers ?? {}) } });
    const text = await response.text();
    await request.assert(response, text);
    results.push({ id, name, status: "PASS" });
  } catch (error) {
    results.push({ id, name, status: "FAIL", reason: error.message });
  } finally {
    await mf.dispose();
  }
}

const json = value => new Reply(JSON.stringify(value), { headers: { "content-type": "application/json" } });
const calls = [];
const upstream = async request => {
  const url = new URL(request.url);
  calls.push({ origin: url.origin, path: url.pathname, auth: request.headers.get("authorization") });
  if (url.origin !== "https://api.multica.ai") return new Reply("unexpected", { status: 400 });
  if (url.pathname === "/api/me") return json({ id: "account" });
  if (url.pathname === "/api/projects") return json({ projects: [{ id: P, title: "Synthetic" }] });
  if (url.pathname === "/api/issues/" + I) return json({ id: I, project_id: P });
  if (url.pathname === "/api/issues/" + I + "/active-task") return json({ tasks: [] });
  return new Reply("unexpected", { status: 404 });
};

await runCase("NEG-10", "missing configuration", { MCP_ACCESS_TOKEN: key }, async () => new Reply("unexpected", { status: 500 }), {
  path: "/api/v1/projects",
  assert: (response, text) => { assert.equal(response.status, 503); assert.match(text, /service_not_configured/); },
});

calls.length = 0;
await runCase("NEG-11", "redirect refusal", bindings, async request => {
  const url = new URL(request.url);
  calls.push({ origin: url.origin, path: url.pathname, auth: request.headers.get("authorization") });
  if (url.pathname === "/api/me") return json({ id: "account" });
  if (url.pathname === "/api/projects") return new Reply(null, { status: 302, headers: { location: "https://evil.invalid/collect" } });
  return new Reply("unexpected", { status: 404 });
}, {
  path: "/api/v1/projects",
  assert: (response, text) => {
    assert.equal(response.status, 502);
    assert.match(text, /upstream_redirect_refused/);
    assert.ok(calls.every(call => call.origin === "https://api.multica.ai"));
    assert.ok(calls.every(call => call.auth === "Bearer mul_test_dummy_only"));
  },
});

calls.length = 0;
await runCase("NEG-12a", "malformed JSON", bindings, async request => {
  const url = new URL(request.url);
  calls.push({ origin: url.origin, path: url.pathname });
  if (url.pathname === "/api/me") return json({ id: "account" });
  if (url.pathname === "/api/projects") return new Reply("{not-json", { headers: { "content-type": "application/json" } });
  return new Reply("unexpected", { status: 404 });
}, { path: "/api/v1/projects", assert: (response, text) => { assert.equal(response.status, 502); assert.match(text, /upstream_invalid_json/); } });

calls.length = 0;
await runCase("NEG-12b", "invalid response shape", bindings, async request => {
  const url = new URL(request.url);
  calls.push({ origin: url.origin, path: url.pathname });
  if (url.pathname === "/api/me") return json({ id: "account" });
  if (url.pathname === "/api/projects") return json({ projects: "not-a-list" });
  return new Reply("unexpected", { status: 404 });
}, { path: "/api/v1/projects", assert: (response, text) => { assert.equal(response.status, 502); assert.match(text, /upstream_unsupported_shape/); } });

calls.length = 0;
await runCase("NEG-12c", "legitimate empty response", bindings, upstream, {
  path: "/api/v1/issues/" + I + "/active-task",
  assert: async (response, text) => { assert.equal(response.status, 200); assert.deepEqual(JSON.parse(text).data, []); },
});

calls.length = 0;
await runCase("NEG-12d", "oversized response", bindings, async request => {
  const url = new URL(request.url);
  calls.push({ origin: url.origin, path: url.pathname });
  if (url.pathname === "/api/me") return json({ id: "account" });
  if (url.pathname === "/api/projects") return new Reply(JSON.stringify({ projects: [{ id: P, title: "x".repeat(600 * 1024) }] }), { headers: { "content-type": "application/json" } });
  return new Reply("unexpected", { status: 404 });
}, { path: "/api/v1/projects", assert: (response, text) => { assert.equal(response.status, 502); assert.match(text, /upstream_response_too_large/); } });

calls.length = 0;
await runCase("NEG-12e", "synthetic credential-marker redaction", bindings, async request => {
  const url = new URL(request.url);
  calls.push({ origin: url.origin, path: url.pathname });
  if (url.pathname === "/api/me") return json({ id: "account" });
  if (url.pathname === "/api/projects") return json({ projects: [{ id: P, title: "Synthetic", secret: "sk-synthetic-marker", url: "https://user:synthetic-password@example.invalid/x" }] });
  return new Reply("unexpected", { status: 404 });
}, {
  path: "/api/v1/projects",
  assert: (response, text) => {
    assert.equal(response.status, 200);
    assert.ok(!text.includes("sk-synthetic-marker"));
    assert.ok(!text.includes("synthetic-password"));
  },
});

const summary = { generated_at: new Date().toISOString(), pass: results.filter(r => r.status === "PASS").length, fail: results.filter(r => r.status === "FAIL").length, results };
writeFileSync("controlled-negative.json", JSON.stringify(summary, null, 2) + "\n");
console.log(`CONTROLLED_NEGATIVE pass=${summary.pass} fail=${summary.fail}`);
if (summary.fail) process.exit(1);
