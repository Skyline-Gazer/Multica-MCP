#!/usr/bin/env node
// NEG-09: obtain real references, redeem them before expiry over REST and MCP,
// wait for the product TTL, then require the gateway's expired_reference
// classification on both transports. Never writes signed URLs to evidence.
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { QualificationClient, QualificationError, resolveGateway, isUuid } from "./lib/qualification.mjs";

const EXIT = { PASS: 0, FAIL: 1, CONFIG: 2 };
const token = process.env.QUALIFICATION_TOKEN;
const timeoutMs = Number(process.env.QUALIFICATION_TIMEOUT_MS ?? 15000);
const output = process.env.QUALIFICATION_EXPIRED_OUTPUT ?? "expired-reference.json";
const graceMs = Number(process.env.QUALIFICATION_EXPIRY_GRACE_MS ?? 10000);
const maxWaitMs = Number(process.env.QUALIFICATION_MAX_WAIT_MS ?? 960000);
const evidence = { id: "NEG-09", name: "expired reference", generated_at: null, git_sha: process.env.GITHUB_SHA ?? null, run_attempt: process.env.GITHUB_RUN_ATTEMPT ? Number(process.env.GITHUB_RUN_ATTEMPT) : null, status: "FAIL" };

function finish(status, reason, code) {
  Object.assign(evidence, { generated_at: new Date().toISOString(), status, ...(reason ? { reason } : {}) });
  const temporary = `${output}.${process.pid}.tmp`;
  writeFileSync(temporary, JSON.stringify(evidence, null, 2) + "\n");
  renameSync(temporary, output);
  console[code ? "error" : "log"](`EXPIRED_${status}${reason ? " " + reason : ""}`);
  process.exit(code);
}

let fixtures;
try {
  const raw = process.env.QUALIFICATION_FIXTURES ?? "{}";
  fixtures = JSON.parse(raw.trim().startsWith("{") ? raw : readFileSync(raw, "utf8"));
} catch { finish("BLOCKED", "invalid QUALIFICATION_FIXTURES", EXIT.CONFIG); }
if (!token || !fixtures?.issue_id) finish("BLOCKED", "missing token or issue fixture", EXIT.CONFIG);
if (!isUuid(fixtures.issue_id)) finish("BLOCKED", "QUALIFICATION_FIXTURES.issue_id must be a UUID", EXIT.CONFIG);
let baseUrl;
try { baseUrl = resolveGateway(process.env.QUALIFICATION_BASE_URL); } catch (error) { finish("BLOCKED", error.message, EXIT.CONFIG); }
if (![timeoutMs, graceMs, maxWaitMs].every(Number.isFinite) || timeoutMs <= 0 || graceMs < 0 || maxWaitMs < 0) finish("BLOCKED", "invalid timing configuration", EXIT.CONFIG);

const client = () => new QualificationClient({ baseUrl, token, timeoutMs });
const referencePath = `/api/v1/issues/${fixtures.issue_id}?view=compact&format=json&delivery=reference`;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const errorCode = text => { try { return JSON.parse(text)?.error ?? null; } catch { return null; } };

// A 200 with an empty or arbitrary success envelope is not a redemption. The
// reference targets the fixture issue, so the redeemed data must contain it.
function redeemedData(body, label) {
  const data = body?.data;
  if (data === null || data === undefined) throw new Error(`${label} redemption returned no data`);
  if (Array.isArray(data)) {
    if (!data.length) throw new Error(`${label} redemption returned an empty collection`);
    if (!data.every(row => row && typeof row === "object" && !Array.isArray(row))) throw new Error(`${label} redemption returned malformed records`);
  } else if (typeof data !== "object" || !Object.keys(data).length) {
    throw new Error(`${label} redemption returned an empty object`);
  }
  const ids = (Array.isArray(data) ? data : [data]).map(row => String(row?.id ?? "").toLowerCase());
  if (!ids.includes(fixtures.issue_id.toLowerCase())) throw new Error(`${label} redemption does not match the issue fixture`);
  return data;
}

function reference(body, label) {
  const resource = body?.resource;
  if (typeof resource?.url !== "string" || !resource.url.startsWith("/api/v1/resources/")) throw new Error(`${label} reference has no relative URL`);
  const expiresAt = Date.parse(resource.expires_at);
  if (!Number.isFinite(expiresAt)) throw new Error(`${label} reference has no expires_at`);
  return { url: resource.url, expiresAt, ttl: resource.expires_in };
}

try {
  const rest = client();
  const restRef = reference(await rest.rest(referencePath), "REST");
  const mcp = client();
  await mcp.initialize("expired-reference");
  const mcpRef = reference(await mcp.callTool("get_issue", { issue_id: fixtures.issue_id, view: "compact", format: "json", delivery: "reference" }), "MCP");

  const restBefore = await rest.restRaw(restRef.url);
  if (restBefore.status !== 200) throw new Error(`pre-expiry REST redemption HTTP ${restBefore.status}`);
  redeemedData(restBefore.json, "REST");
  const mcpBefore = await mcp.callToolRaw("fetch_resource", { url: mcpRef.url });
  if (mcpBefore.isError === true) throw new Error("pre-expiry MCP redemption isError");
  const mcpBeforeText = mcpBefore.content.find(item => item?.type === "text")?.text;
  if (typeof mcpBeforeText !== "string") throw new Error("pre-expiry MCP redemption returned no text");
  let mcpBody;
  try { mcpBody = JSON.parse(mcpBeforeText); } catch { throw new Error("pre-expiry MCP redemption returned invalid JSON"); }
  redeemedData(mcpBody, "MCP");
  evidence.pre_expiry = { rest: restBefore.status, mcp: "redeemed" };

  const expiresAt = Math.max(restRef.expiresAt, mcpRef.expiresAt);
  const waitMs = Math.max(0, expiresAt + graceMs - Date.now());
  if (waitMs > maxWaitMs) throw new Error(`reference TTL wait ${waitMs}ms exceeds bound ${maxWaitMs}ms`);
  evidence.waited_ms = waitMs;
  evidence.ttl_seconds = restRef.ttl;
  await sleep(waitMs);

  const restAfter = await rest.restRaw(restRef.url);
  const restError = errorCode(restAfter.text);
  if (restAfter.status !== 410 || restError !== "expired_reference") throw new Error(`post-expiry REST HTTP ${restAfter.status} error=${restError}`);

  // A fresh MCP session after the wait; the tool result must be the gateway's
  // expired_reference body, not a transport, session or protocol failure.
  const mcpAfterClient = client();
  await mcpAfterClient.initialize("expired-reference");
  const mcpAfter = await mcpAfterClient.callToolRaw("fetch_resource", { url: mcpRef.url });
  const mcpText = mcpAfter.content.find(item => item?.type === "text")?.text ?? "";
  const mcpError = errorCode(mcpText);
  if (mcpAfter.isError !== true || mcpError !== "expired_reference") throw new Error(`post-expiry MCP isError=${mcpAfter.isError} error=${mcpError}`);
  evidence.post_expiry = { rest: restAfter.status, rest_error: restError, mcp_is_error: true, mcp_error: mcpError };
  finish("PASS", null, EXIT.PASS);
} catch (error) {
  const kind = error instanceof QualificationError ? error.kind : "assertion";
  finish("FAIL", `${kind}: ${error.message}`, EXIT.FAIL);
}
