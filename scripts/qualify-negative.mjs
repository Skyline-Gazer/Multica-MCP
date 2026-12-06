#!/usr/bin/env node
// Controlled negative qualification. Requires an isolated Worker; never targets production.
import { readFileSync, writeFileSync } from "node:fs";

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
const parsedBase = new URL(base);
const local = parsedBase.hostname === "localhost" || parsedBase.hostname === "127.0.0.1";
if (!local && !/^multica-mcp-qualification\.[a-z0-9-]+\.workers\.dev$/.test(parsedBase.hostname)) { console.error("NEGATIVE_BLOCKED gateway is not an isolated qualification hostname"); process.exit(EXIT.CONFIG); }
if (parsedBase.protocol !== "https:" && !/^http:\/\/(localhost|127\.0\.0\.1)([:/]|$)/.test(parsedBase.href)) { console.error("NEGATIVE_BLOCKED gateway must be HTTPS (HTTP only for localhost)"); process.exit(EXIT.CONFIG); }

async function request(path, options = {}) {
  const target = new URL(path, base);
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
  { id: "NEG-01", name: "missing bearer", run: async () => (await request("/api/v1/projects")).status === 401 },
  { id: "NEG-02", name: "invalid bearer", run: async () => (await request("/api/v1/projects", { headers: { Authorization: "Bearer invalid" } })).status === 401 },
  { id: "NEG-03", name: "browser Origin rejected", run: async () => (await request("/api/v1/projects", { headers: { Authorization: `Bearer ${token}`, Origin: "https://example.invalid" } })).status === 403 },
  { id: "NEG-04", name: "invalid UUID", run: async () => (await request("/api/v1/issues/not-a-uuid", { headers: { Authorization: `Bearer ${token}` } })).status === 400 },
  { id: "NEG-05", name: "invalid pagination", run: async () => (await request("/api/v1/issues?limit=0", { headers: { Authorization: `Bearer ${token}` } })).status === 400 },
  { id: "NEG-06", name: "foreign project", fixture: "second_project_id", required: true, run: async id => (await request(`/api/v1/projects/${id}`, { headers: { Authorization: `Bearer ${token}` } })).status === 403 },
  { id: "NEG-07", name: "foreign issue", fixture: "second_issue_id", required: true, run: async id => (await request(`/api/v1/issues/${id}`, { headers: { Authorization: `Bearer ${token}` } })).status === 403 },
  { id: "NEG-08", name: "tampered reference", fixture: "issue_id", run: async id => {
    const comments = await request(`/api/v1/issues/${id}/comments?view=compact&format=json&delivery=reference`, { headers: { Authorization: `Bearer ${token}` } });
    if (comments.status !== 200) return false;
    const url = JSON.parse(comments.text)?.resource?.url;
    if (typeof url !== "string") return false;
    const segments = url.split(".");
    if (segments.length < 3) return false;
    const signature = segments[segments.length - 2];
    segments[segments.length - 2] = (signature[0] === "A" ? "B" : "A") + signature.slice(1);
    const tampered = segments.join(".");
    return (await request(tampered, { headers: { Authorization: `Bearer ${token}` } })).status === 400;
  } },
  { id: "NEG-09", name: "expired reference", status: "BLOCKED", reason: "requires waiting for TTL" },
  { id: "NEG-10", name: "missing configuration", status: "BLOCKED", reason: "requires a misconfigured isolated Worker" },
  { id: "NEG-11", name: "redirect refusal", status: "BLOCKED", reason: "requires a controlled upstream redirect fixture" },
  { id: "NEG-12", name: "malformed / empty / oversized / secret-marker fixtures", status: "BLOCKED", reason: "requires controlled upstream fixtures" },
];

const results = [];
for (const item of cases) {
  if (item.status === "BLOCKED") { results.push({ id: item.id, name: item.name, status: "BLOCKED", reason: item.reason }); continue; }
  if (item.fixture && !fixtures[item.fixture]) { results.push({ id: item.id, name: item.name, status: item.required ? "BLOCKED_REQUIRED" : "BLOCKED", reason: `missing fixture ${item.fixture}` }); continue; }
  try {
    const ok = await item.run(item.fixture ? fixtures[item.fixture] : undefined);
    results.push({ id: item.id, name: item.name, status: ok ? "PASS" : "FAIL" });
  } catch (error) {
    results.push({ id: item.id, name: item.name, status: "FAIL", reason: error.message });
  }
}
const summary = { generated_at: new Date().toISOString(), base_url: new URL(base).origin, pass: results.filter(r => r.status === "PASS").length, fail: results.filter(r => r.status === "FAIL").length, blocked: results.filter(r => r.status === "BLOCKED").length, blocked_required: results.filter(r => r.status === "BLOCKED_REQUIRED").length, results };
writeFileSync(output, JSON.stringify(summary, null, 2) + "\n");
console.log(`NEGATIVE_QUALIFICATION pass=${summary.pass} fail=${summary.fail} blocked=${summary.blocked} blocked_required=${summary.blocked_required} output=${output}`);
if (summary.fail) process.exit(EXIT.FAIL);
if (summary.blocked_required) process.exit(EXIT.BLOCKED);
process.exit(EXIT.PASS);
