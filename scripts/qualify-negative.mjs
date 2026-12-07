#!/usr/bin/env node
// Controlled negative qualification. Requires an isolated Worker; never targets production.
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { resolveGateway, isUuid } from "./lib/qualification.mjs";

const EXIT = { PASS: 0, FAIL: 1, CONFIG: 2, BLOCKED: 3 };
const base = process.env.QUALIFICATION_BASE_URL;
const token = process.env.QUALIFICATION_TOKEN;
const fixtures = (() => {
  const value = process.env.QUALIFICATION_FIXTURES;
  if (!value) return {};
  try {
    const parsed = JSON.parse(value.trim().startsWith("{") ? value : readFileSync(value, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch { return {}; }
})();
const output = process.env.QUALIFICATION_NEGATIVE_OUTPUT ?? "qualification-negative.json";
const timeout = Number(process.env.QUALIFICATION_TIMEOUT_MS ?? 15000);
if (!base || !token) { console.error("NEGATIVE_BLOCKED missing QUALIFICATION_BASE_URL or QUALIFICATION_TOKEN"); process.exit(EXIT.CONFIG); }
let parsedBase;
try { parsedBase = resolveGateway(base); } catch (error) { console.error(`NEGATIVE_BLOCKED ${error.message}`); process.exit(EXIT.CONFIG); }
if (!Number.isFinite(timeout) || timeout <= 0) { console.error("NEGATIVE_BLOCKED invalid QUALIFICATION_TIMEOUT_MS"); process.exit(EXIT.CONFIG); }
const runAttempt = process.env.GITHUB_RUN_ATTEMPT ? Number(process.env.GITHUB_RUN_ATTEMPT) : null;

// Foreign fixtures must be well-formed and distinct from the configured scope.
// Existence cannot be proven through a denying gateway; the operator attests it,
// and the exact error code proves scope enforcement rather than an auth failure.
for (const key of ["project_id", "issue_id"]) {
  if (!Object.hasOwn(fixtures, key)) continue;
  if (!isUuid(fixtures[key])) {
    console.error(`NEGATIVE_BLOCKED QUALIFICATION_FIXTURES.${key} must be a UUID`);
    process.exit(EXIT.CONFIG);
  }
}
for (const [key, configured] of [["second_project_id", fixtures.project_id], ["second_issue_id", fixtures.issue_id]]) {
  if (!Object.hasOwn(fixtures, key)) continue;
  const value = fixtures[key];
  if (!isUuid(value) || (configured && value.toLowerCase() === String(configured).toLowerCase())) {
    console.error(`NEGATIVE_BLOCKED QUALIFICATION_FIXTURES.${key} must be a UUID distinct from the configured fixture`);
    process.exit(EXIT.CONFIG);
  }
}

async function request(path, options = {}) {
  const target = new URL(path, parsedBase);
  if (target.origin !== parsedBase.origin) throw new Error("refusing cross-origin resource URL");
  const response = await fetch(target, {
    ...options,
    redirect: "manual",
    signal: AbortSignal.timeout(timeout),
    headers: { Accept: "application/json", ...(options.headers ?? {}) },
  });
  return { status: response.status, text: await response.text() };
}

const cases = [
  { id: "NEG-01", name: "missing bearer", status: 401, code: "unauthorized", run: async () => request("/api/v1/projects") },
  { id: "NEG-02", name: "invalid bearer", status: 401, code: "unauthorized", run: async () => request("/api/v1/projects", { headers: { Authorization: "Bearer invalid" } }) },
  { id: "NEG-03", name: "browser Origin rejected", status: 403, code: "browser_origin_not_allowed", run: async () => request("/api/v1/projects", { headers: { Authorization: `Bearer ${token}`, Origin: "https://example.invalid" } }) },
  { id: "NEG-04", name: "invalid UUID", status: 400, code: "invalid_issue_id", run: async () => request("/api/v1/issues/not-a-uuid", { headers: { Authorization: `Bearer ${token}` } }) },
  { id: "NEG-05", name: "invalid pagination", status: 400, code: "invalid_query", run: async () => request("/api/v1/issues?limit=0", { headers: { Authorization: `Bearer ${token}` } }) },
  // A bare 403 could be an auth or origin failure. The scope-specific code is
  // what proves the project boundary rejected a valid foreign resource.
  { id: "NEG-06", name: "foreign project", fixture: "second_project_id", status: 403, code: "scope_denied", run: async id => request(`/api/v1/projects/${id}`, { headers: { Authorization: `Bearer ${token}` } }) },
  { id: "NEG-07", name: "foreign issue", fixture: "second_issue_id", status: 403, code: "scope_or_shape_denied", run: async id => request(`/api/v1/issues/${id}`, { headers: { Authorization: `Bearer ${token}` } }) },
  { id: "NEG-08", name: "tampered reference", fixture: "issue_id", status: 400, code: "invalid_reference", run: async id => {
    const comments = await request(`/api/v1/issues/${id}/comments?view=compact&format=json&delivery=reference`, { headers: { Authorization: `Bearer ${token}` } });
    // A failed issuance must not masquerade as a successful tamper rejection.
    if (comments.status !== 200) throw new Error(`reference issuance HTTP ${comments.status}; expected 200`);
    const url = JSON.parse(comments.text)?.resource?.url;
    if (typeof url !== "string" || !url) throw new Error("reference issuance returned no URL");
    const segments = url.split(".");
    if (segments.length < 3) throw new Error("reference URL has no signature segment");
    const signature = segments[segments.length - 2];
    segments[segments.length - 2] = (signature[0] === "A" ? "B" : "A") + signature.slice(1);
    const tampered = segments.join(".");
    return request(tampered, { headers: { Authorization: `Bearer ${token}` } });
  } },
];

const errorCode = text => { try { return JSON.parse(text)?.error ?? null; } catch { return null; } };

const results = [];
for (const item of cases) {
  if (item.fixture && !fixtures[item.fixture]) { results.push({ id: item.id, name: item.name, status: "BLOCKED_REQUIRED", reason: `missing fixture ${item.fixture}` }); continue; }
  try {
    const response = await item.run(item.fixture ? fixtures[item.fixture] : undefined);
    const code = errorCode(response.text);
    const ok = response.status === item.status && code === item.code;
    results.push({ id: item.id, name: item.name, status: ok ? "PASS" : "FAIL", ...(ok ? {} : { reason: `HTTP ${response.status} ${code ?? "no error code"}; expected ${item.status} ${item.code}` }) });
  } catch (error) {
    results.push({ id: item.id, name: item.name, status: "FAIL", reason: error.message });
  }
}
const summary = { generated_at: new Date().toISOString(), git_sha: process.env.GITHUB_SHA ?? null, run_attempt: runAttempt, scope: "NEG-01..NEG-08 only; NEG-09 expired-reference and NEG-10..12 controlled runtime are separate artifacts", base_url: parsedBase.origin, pass: results.filter(r => r.status === "PASS").length, fail: results.filter(r => r.status === "FAIL").length, blocked_required: results.filter(r => r.status === "BLOCKED_REQUIRED").length, results };
const temporary = `${output}.${process.pid}.tmp`;
writeFileSync(temporary, JSON.stringify(summary, null, 2) + "\n");
renameSync(temporary, output);
console.log(`NEGATIVE_QUALIFICATION pass=${summary.pass} fail=${summary.fail} blocked_required=${summary.blocked_required} output=${output}`);
if (summary.fail) process.exit(EXIT.FAIL);
if (summary.blocked_required) process.exit(EXIT.BLOCKED);
process.exit(EXIT.PASS);
