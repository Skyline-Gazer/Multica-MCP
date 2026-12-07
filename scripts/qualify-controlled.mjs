#!/usr/bin/env node
// Controlled workerd/runtime negatives. No external network and no production bindings.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync, renameSync, writeFileSync } from "node:fs";

const require = createRequire(import.meta.url);
const fromWrangler = createRequire(require.resolve("wrangler"));
const { Miniflare, Response: MFResponse } = fromWrangler("miniflare");
const Reply = MFResponse ?? Response;
const cfg = JSON.parse(readFileSync("wrangler.jsonc", "utf8"));
const P = "11111111-1111-4111-8111-111111111111";
const I = "33333333-3333-4333-8333-333333333333";
const key = "a".repeat(64);
// A short `mul_` value is a valid configured PAT but is shorter than the generic
// 12-character redaction pattern, so NEG-12g isolates exact configured-secret
// replacement rather than the generic token-shape scrubber.
const bindings = { MULTICA_PAT: "mul_shortpat", MULTICA_WORKSPACE_ID: "thebe-vz32", MULTICA_PROJECT_ID: P, MCP_ACCESS_TOKEN: key };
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
  let mf;
  try {
    // Construction is part of the guarded case: a Miniflare failure must be a
    // recorded FAIL, not an escape that leaves the evidence file unwritten.
    mf = runtime(env, handler);
    const response = await mf.dispatchFetch("https://gateway.test" + request.path, { headers: { authorization: "Bearer " + key, ...(request.headers ?? {}) } });
    const text = await response.text();
    await request.assert(response, text);
    results.push({ id, name, status: "PASS" });
  } catch (error) {
    results.push({ id, name, status: "FAIL", reason: error.message });
  } finally {
    await mf?.dispose();
  }
}

const A = "44444444-4444-4444-8444-444444444444";
const PAT_MARKER = bindings.MULTICA_PAT;
const SK_MARKER = "sk-SyntheticMarker0123456789";
const json = value => new Reply(JSON.stringify(value), { headers: { "content-type": "application/json" } });
const calls = [];
// One recording upstream; each case overrides only the path under test.
function upstream(overrides = {}) {
  return async request => {
    const url = new URL(request.url);
    calls.push({ origin: url.origin, path: url.pathname, auth: request.headers.get("authorization") });
    if (url.origin !== "https://api.multica.ai") return new Reply("unexpected", { status: 400 });
    if (Object.hasOwn(overrides, url.pathname)) return overrides[url.pathname]();
    if (url.pathname === "/api/me") return json({ id: "account" });
    if (url.pathname === "/api/projects") return json({ projects: [{ id: P, title: "Synthetic" }] });
    if (url.pathname === "/api/issues/" + I) return json({ id: I, project_id: P });
    return new Reply("unexpected", { status: 404 });
  };
}
const body = text => JSON.parse(text);
const run = async (id, name, overrides, path, check, env = bindings) => {
  calls.length = 0;
  await runCase(id, name, env, upstream(overrides), { path, assert: check });
};

await run("NEG-10", "missing configuration", {}, "/api/v1/projects", (response, text) => {
  assert.equal(response.status, 503);
  assert.equal(body(text).error, "service_not_configured");
  assert.equal(calls.length, 0, "no upstream request without configuration");
}, { MCP_ACCESS_TOKEN: key });

await run("NEG-11", "redirect refusal", {
  "/api/projects": () => new Reply(null, { status: 302, headers: { location: "https://evil.invalid/collect" } }),
}, "/api/v1/projects", (response, text) => {
  assert.equal(response.status, 502);
  assert.equal(body(text).error, "upstream_redirect_refused");
  const redirected = calls.filter(call => call.path === "/api/projects");
  assert.equal(redirected.length, 1, "the redirecting upstream request was made exactly once");
  assert.equal(redirected[0].origin, "https://api.multica.ai");
  assert.equal(redirected[0].auth, "Bearer " + PAT_MARKER);
  assert.ok(calls.every(call => call.origin === "https://api.multica.ai"), "redirect destination never contacted");
  assert.ok(!text.includes("evil.invalid"));
});

await run("NEG-12a", "malformed JSON", {
  "/api/projects": () => new Reply("{not-json", { headers: { "content-type": "application/json" } }),
}, "/api/v1/projects", (response, text) => { assert.equal(response.status, 502); assert.equal(body(text).error, "upstream_invalid_json"); });

await run("NEG-12b", "invalid envelope", {
  "/api/projects": () => json({ projects: "not-a-list" }),
}, "/api/v1/projects", (response, text) => { assert.equal(response.status, 502); assert.equal(body(text).error, "upstream_unsupported_shape"); });

await run("NEG-12c", "invalid row", {
  "/api/agents": () => json({ agents: [42] }),
}, "/api/v1/agents", (response, text) => { assert.equal(response.status, 502); assert.equal(body(text).error, "unsupported_compact_shape"); });

await run("NEG-12d", "legitimate empty collection", {
  ["/api/issues/" + I + "/active-task"]: () => json({ tasks: [] }),
}, "/api/v1/issues/" + I + "/active-task", (response, text) => {
  assert.equal(response.status, 200);
  assert.deepEqual(body(text).data, []);
  assert.ok(calls.some(call => call.path === "/api/issues/" + I + "/active-task"));
});

await run("NEG-12e", "legitimate empty map", {
  ["/api/issues/" + I + "/metadata"]: () => json({ metadata: {} }),
}, "/api/v1/issues/" + I + "/metadata", (response, text) => {
  assert.equal(response.status, 200);
  assert.deepEqual(body(text).data, {});
  assert.ok(calls.some(call => call.path === "/api/issues/" + I + "/metadata"));
});

await run("NEG-12f", "oversized response", {
  "/api/projects": () => new Reply(JSON.stringify({ projects: [{ id: P, title: "x".repeat(600 * 1024) }] }), { headers: { "content-type": "application/json" } }),
}, "/api/v1/projects", (response, text) => { assert.equal(response.status, 502); assert.equal(body(text).error, "upstream_response_too_large"); });

// Markers sit in `title`, which compact projection keeps, so only redaction can remove them.
await run("NEG-12g", "secret-marker redaction in a projected field", {
  "/api/projects": () => json({ projects: [{ id: P, title: `Synthetic ${SK_MARKER} and ${PAT_MARKER}` }] }),
}, "/api/v1/projects", (response, text) => {
  assert.equal(response.status, 200);
  const data = body(text).data;
  assert.equal(data.length, 1);
  assert.equal(data[0].id, P);
  assert.equal(data[0].title, "Synthetic [REDACTED] and [REDACTED]");
  assert.ok(!text.includes(SK_MARKER) && !text.includes(PAT_MARKER));
});

await run("NEG-12h", "credential-bearing MCP server URL sanitization", {
  ["/api/agents/" + A + "/mcp-servers"]: () => json({ servers: [{ id: "srv-1", name: "Synthetic server", url: "https://syn-user:syn-pass-marker@mcp.example.test/private/tokenpath?key=syn-query-marker#frag" }] }),
}, "/api/v1/agents/" + A + "/mcp-servers", (response, text) => {
  assert.equal(response.status, 200);
  const data = body(text).data;
  assert.equal(data.length, 1);
  assert.equal(data[0].id, "srv-1");
  assert.equal(data[0].name, "Synthetic server");
  assert.equal(data[0].url, "https://mcp.example.test");
  for (const marker of ["syn-user", "syn-pass-marker", "syn-query-marker", "tokenpath", "frag"]) assert.ok(!text.includes(marker), marker);
});

const summary = { generated_at: new Date().toISOString(), git_sha: process.env.GITHUB_SHA ?? null, run_attempt: process.env.GITHUB_RUN_ATTEMPT ? Number(process.env.GITHUB_RUN_ATTEMPT) : null, evidence: "controlled_runtime_synthetic_upstream", pass: results.filter(r => r.status === "PASS").length, fail: results.filter(r => r.status === "FAIL").length, results };
const output = process.env.QUALIFICATION_CONTROLLED_OUTPUT ?? "controlled-negative.json";
const temporary = `${output}.${process.pid}.tmp`;
writeFileSync(temporary, JSON.stringify(summary, null, 2) + "\n");
renameSync(temporary, output);
console.log(`CONTROLLED_NEGATIVE pass=${summary.pass} fail=${summary.fail}`);
for (const row of results.filter(r => r.status !== "PASS")) console.error(`  ${row.id} ${row.reason}`);
if (summary.fail) process.exit(1);
