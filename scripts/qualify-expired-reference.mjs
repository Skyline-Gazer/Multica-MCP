#!/usr/bin/env node
// NEG-09: obtain a real reference, redeem before expiry, wait, require 410.
import { writeFileSync } from "node:fs";

const base = process.env.QUALIFICATION_BASE_URL;
const token = process.env.QUALIFICATION_TOKEN;
const fixtures = JSON.parse(process.env.QUALIFICATION_FIXTURES ?? "{}");
const timeout = Number(process.env.QUALIFICATION_TIMEOUT_MS ?? 15000);
const output = process.env.QUALIFICATION_EXPIRED_OUTPUT ?? "expired-reference.json";
if (!base || !token || !fixtures.issue_id) { console.error("EXPIRED_BLOCKED missing gateway or issue fixture"); process.exit(2); }
const baseUrl = new URL(base);
const local = baseUrl.hostname === "localhost" || baseUrl.hostname === "127.0.0.1";
if (!local && !/^multica-mcp-qualification\.[a-z0-9-]+\.workers\.dev$/.test(baseUrl.hostname)) { console.error("EXPIRED_BLOCKED gateway is not the isolated qualification Worker"); process.exit(2); }

async function rest(path, options = {}) {
  const target = new URL(path, baseUrl);
  if (target.origin !== baseUrl.origin) throw new Error("cross-origin refused");
  const response = await fetch(target, { ...options, redirect: "manual", signal: AbortSignal.timeout(timeout), headers: { Accept: "application/json", ...(options.headers ?? {}) } });
  return { status: response.status, text: await response.text() };
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const comments = await rest(`/api/v1/issues/${fixtures.issue_id}/comments?view=compact&format=json&delivery=reference`, { headers: { Authorization: `Bearer ${token}` } });
if (comments.status !== 200) { console.error(`EXPIRED_FAIL reference issuance ${comments.status}`); process.exit(1); }
const resource = JSON.parse(comments.text)?.resource;
if (!resource?.url) { console.error("EXPIRED_FAIL no reference URL"); process.exit(1); }
const before = await rest(resource.url, { headers: { Authorization: `Bearer ${token}` } });
if (before.status !== 200) { console.error(`EXPIRED_FAIL pre-expiry redemption ${before.status}`); process.exit(1); }

const expiresAt = resource.expires_at ? Date.parse(resource.expires_at) : Date.now() + 900_000;
const waitMs = Math.max(0, expiresAt + 10_000 - Date.now());
await sleep(waitMs);
const after = await rest(resource.url, { headers: { Authorization: `Bearer ${token}` } });
if (after.status !== 410) { console.error(`EXPIRED_FAIL post-expiry redemption ${after.status}`); process.exit(1); }
if (!/expired_reference/.test(after.text)) { console.error("EXPIRED_FAIL wrong error classification"); process.exit(1); }

const mcp = await fetch(new URL("/mcp", baseUrl), { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "expired-reference", version: "1" } } }), signal: AbortSignal.timeout(timeout) });
if (!mcp.ok) { console.error(`EXPIRED_FAIL MCP initialize ${mcp.status}`); process.exit(1); }
const sessionId = mcp.headers.get("mcp-session-id");
const sessionHeaders = sessionId ? { "Mcp-Session-Id": sessionId } : {};
const initialized = await mcp.json();
const protocol = initialized.result?.protocolVersion;
if (!protocol) { console.error("EXPIRED_FAIL MCP protocol"); process.exit(1); }
await fetch(new URL("/mcp", baseUrl), { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, "MCP-Protocol-Version": protocol, ...sessionHeaders }, body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized", params: {} }), signal: AbortSignal.timeout(timeout) });
const mcpResult = await fetch(new URL("/mcp", baseUrl), { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: `Bearer ${token}`, "MCP-Protocol-Version": protocol }, body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "fetch_resource", arguments: { url: resource.url } } }), signal: AbortSignal.timeout(timeout) });
const mcpBody = await mcpResult.json();
if (!mcpBody.result?.isError || !/expired_reference/.test(mcpBody.result?.content?.[0]?.text ?? "")) { console.error("EXPIRED_FAIL MCP expired behavior"); process.exit(1); }

const result = { generated_at: new Date().toISOString(), status: "PASS", pre_expiry: before.status, post_expiry: after.status, mcp_is_error: true, waited_ms: waitMs, expires_at: resource.expires_at };
writeFileSync(output, JSON.stringify(result, null, 2) + "\n");
console.log(`EXPIRED_REFERENCE_PASS waited_ms=${waitMs}`);
