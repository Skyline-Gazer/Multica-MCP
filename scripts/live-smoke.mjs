#!/usr/bin/env node
// Live gateway smoke. Requires real credentials in the environment; prints no secret values.
// GATEWAY_URL, MCP_ACCESS_TOKEN, MULTICA_PAT are required.
const base = process.env.GATEWAY_URL;
const token = process.env.MCP_ACCESS_TOKEN;
const required = { GATEWAY_URL: base, MCP_ACCESS_TOKEN: token };
const missing = Object.entries(required).filter(([, value]) => !value).map(([key]) => key);
if (missing.length) {
  console.error(`LIVE_SMOKE_BLOCKED missing ${missing.join(", ")}`);
  process.exit(2);
}
if (!/^https:\/\//.test(base) && !/^http:\/\/(localhost|127\.0\.0\.1)([:/]|$)/.test(base)) {
  console.error("LIVE_SMOKE_BLOCKED GATEWAY_URL must be HTTPS (HTTP only for localhost)");
  process.exit(2);
}
const auth = { Authorization: "Bearer " + token, Accept: "application/json" };

async function jsonFetch(path, init = {}) {
  const response = await fetch(new URL(path, base), { ...init, redirect: "manual", headers: { ...auth, ...(init.headers ?? {}) } });
  if (response.status >= 300 && response.status < 400) throw new Error(`${path} refused redirect`);
  const text = await response.text();
  if (!response.ok) throw new Error(`${path} HTTP ${response.status}`);
  return text ? JSON.parse(text) : null;
}

async function mcp(body, protocol) {
  const headers = { ...auth, "Content-Type": "application/json", Accept: "application/json, text/event-stream" };
  if (protocol) headers["MCP-Protocol-Version"] = protocol;
  const response = await fetch(new URL("/mcp", base), { method: "POST", redirect: "manual", headers, body: JSON.stringify(body) });
  if (response.status >= 300 && response.status < 400) throw new Error("/mcp refused redirect");
  if (!response.ok) throw new Error(`/mcp HTTP ${response.status}`);
  const text = await response.text();
  if (text.startsWith("{")) return JSON.parse(text);
  const line = text.split(/\r?\n/).find(value => value.startsWith("data: "));
  if (!line) throw new Error("MCP response had no JSON data");
  return JSON.parse(line.slice(6));
}

const diagnostics = await jsonFetch("/api/v1/diagnostics?probe=upstream");
if (diagnostics.configured !== true || diagnostics.upstream?.account?.status !== "PASS") {
  throw new Error("diagnostics did not report a configured account PASS");
}
const issues = await jsonFetch("/api/v1/issues?view=compact&format=json&limit=1");
if (!Array.isArray(issues?.data?.items)) throw new Error("issue list did not return the expected items array");

const init = await mcp({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "live-smoke", version: "1" } } });
const version = init.result?.protocolVersion;
if (!version) throw new Error("MCP initialize failed");
const listing = await mcp({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }, version);
if (!Array.isArray(listing.result?.tools) || !listing.result.tools.some(tool => tool.name === "get_issue")) {
  throw new Error("MCP tools/list did not include get_issue");
}
console.log(`LIVE_SMOKE_PASS rest=ok mcp=ok tools=${listing.result.tools.length}`);
