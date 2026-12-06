import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { spawn } from "node:child_process";

const P = "11111111-1111-4111-8111-111111111111";
const I = "33333333-3333-4333-8333-333333333333";
const TOKEN = "a".repeat(64);

function startGateway(mode) {
  const server = http.createServer((req, res) => {
    const send = (status, body, type = "application/json") => {
      res.writeHead(status, { "content-type": type });
      res.end(typeof body === "string" ? body : JSON.stringify(body));
    };
    if (req.headers.authorization !== "Bearer " + TOKEN) return send(401, { error: "unauthorized" });
    if (req.method === "GET" && req.url.startsWith("/api/v1/diagnostics")) {
      if (mode === "redirect") {
        res.writeHead(302, { location: "https://evil.example/" });
        return res.end();
      }
      return send(200, { configured: true, upstream: { account: { status: "PASS" } } });
    }
    if (req.method === "GET" && req.url.startsWith("/api/v1/projects")) return send(200, { data: [{ id: P }] });
    if (req.method === "GET" && req.url.startsWith("/api/v1/issues")) {
      const items = (mode === "empty" || mode === "emptyJsonTsvRows") ? [] : mode === "malformed" ? [{ identifier: "ABC-1" }] : [{ id: I, identifier: "ABC-1" }];
      return send(200, { data: { items } });
    }
    if (req.method === "POST" && req.url === "/mcp") {
      let body = "";
      req.on("data", chunk => (body += chunk));
      req.on("end", () => {
        const message = JSON.parse(body);
        if (message.id === undefined) {
          res.writeHead(mode === "notify200" ? 200 : 202);
          return res.end();
        }
        const reply = (result, error) => {
          const payload = { jsonrpc: "2.0", id: message.id, ...(error ? { error } : { result }) };
          if (mode === "sse" || mode === "mixed") {
            res.writeHead(200, { "content-type": mode === "mixed" ? "Text/Event-Stream" : "text/event-stream" });
            const separator = mode === "mixed" ? "\r" : "\n";
            return res.end(`event: message${separator}data: ${JSON.stringify(payload)}${separator}${separator}`);
          }
          if (mode === "badJson" && message.method === "tools/list") return send(200, "{not json", "application/json");
          return send(200, payload, mode === "mixed" ? "Application/JSON" : "application/json");
        };
        if (message.method === "initialize") return reply({ protocolVersion: "2025-11-25", capabilities: {}, serverInfo: { name: "mock" } });
        if (message.method === "tools/list") {
          return reply({ tools: ["list_projects", "list_issues", "get_issue", "get_issue_comments", "get_issue_runs", "get_issue_usage", "get_active_task", "fetch_resource"].map(name => ({ name })) });
        }
        if (message.method === "tools/call") {
          const { name, arguments: args } = message.params;
          if (mode === "toolError" && name === "get_issue") return reply({ isError: true, content: [{ type: "text", text: "upstream failed" }] });
          const text = (() => {
            if (name === "list_projects") return JSON.stringify({ data: [{ id: P }] });
            if (name === "list_issues") {
              if (args?.format === "tsv") {
                if (mode === "badTsv") return "metadata\tvalue\n";
                if (mode === "empty") return "identifier\tstatus\n";
                if (mode === "emptyJsonTsvRows") return "identifier\tstatus\nABC-1\topen\n";
                if (mode === "tsvEmpty") return "identifier\tstatus\n";
                if (mode === "tsvBlank") return "identifier\tstatus\n\topen\n";
                if (mode === "tsvMissingId") return "identifier\tstatus\n\\M\topen\n";
                return "identifier\tstatus\nABC-1\topen\n";
              }
              const item = mode === "mismatch" ? { id: "44444444-4444-4444-8444-444444444444" } : { id: I, identifier: "ABC-1" };
              return JSON.stringify({ data: { items: (mode === "empty" || mode === "emptyJsonTsvRows") ? [] : [item] } });
            }
            if (name === "get_issue") return JSON.stringify({ data: { id: I } });
            if (name === "get_issue_comments") return args?.delivery === "reference" ? JSON.stringify({ resource: { url: "/api/v1/resources/abc.json" } }) : JSON.stringify({ data: [] });
            if (name === "fetch_resource") {
              if (args?.url !== "/api/v1/resources/abc.json") return JSON.stringify({ error: "bad_url" });
              return mode === "refText" ? "not-json" : JSON.stringify({ data: [] });
            }
            return JSON.stringify({ data: [] });
          })();
          return reply({ content: [{ type: "text", text }] });
        }
        return reply(null, { code: -32601, message: "method not found" });
      });
      return;
    }
    send(404, { error: "not_found" });
  });
  return new Promise(resolve => server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port })));
}

function runScript(env) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, ["scripts/live-smoke.mjs"], { env: { ...process.env, ...env } });
    let stdout = "", stderr = "";
    child.stdout.on("data", chunk => (stdout += chunk));
    child.stderr.on("data", chunk => (stderr += chunk));
    child.on("close", code => resolve({ code, stdout, stderr }));
  });
}

async function withGateway(mode, fn) {
  const { server, port } = await startGateway(mode);
  try {
    return await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

const baseEnv = { GATEWAY_URL: "", MCP_ACCESS_TOKEN: TOKEN, LIVE_SMOKE_TIMEOUT_MS: "5000" };

test("live smoke passes against JSON, SSE and mixed-case/CR transports", async () => {
  for (const mode of ["json", "sse", "mixed"]) {
    await withGateway(mode, async url => {
      const result = await runScript({ ...baseEnv, GATEWAY_URL: url });
      assert.equal(result.code, 0, result.stderr);
      assert.match(result.stdout, /LIVE_SMOKE_PASS/);
      assert.ok(!result.stdout.includes(TOKEN));
    });
  }
});

test("live smoke fails on tool-level errors, invalid JSON and redirects", async () => {
  for (const [mode, pattern] of [["toolError", /isError/], ["badJson", /invalid response/], ["redirect", /refused redirect/]]) {
    await withGateway(mode, async url => {
      const result = await runScript({ ...baseEnv, GATEWAY_URL: url });
      assert.equal(result.code, 1, result.stderr);
      assert.match(result.stderr, pattern);
      assert.ok(!result.stderr.includes(TOKEN));
    });
  }
});

test("live smoke fails on inconsistent lists, malformed records, broken TSV and non-JSON reference", async () => {
  for (const [mode, pattern] of [["mismatch", /lists differ/], ["malformed", /without ids/], ["badTsv", /does not match requested columns/], ["tsvEmpty", /no data rows/], ["emptyJsonTsvRows", /sample is empty but TSV returned issues/], ["tsvBlank", /missing identifier/], ["tsvMissingId", /missing identifier/], ["refText", /invalid JSON/], ["notify200", /expected HTTP 202/]]) {
    await withGateway(mode, async url => {
      const result = await runScript({ ...baseEnv, GATEWAY_URL: url });
      assert.equal(result.code, 1, result.stderr);
      assert.match(result.stderr, pattern);
    });
  }
});

test("live smoke reports partial when no issue fixture exists", async () => {
  await withGateway("empty", async url => {
    const result = await runScript({ ...baseEnv, GATEWAY_URL: url });
    assert.equal(result.code, 3, result.stderr);
    assert.match(result.stdout, /LIVE_SMOKE_PARTIAL/);
  });
});

test("live smoke blocks on missing credentials and insecure remote URLs", async () => {
  const missing = await runScript({ GATEWAY_URL: "", MCP_ACCESS_TOKEN: "" });
  assert.equal(missing.code, 2);
  assert.match(missing.stderr, /LIVE_SMOKE_BLOCKED missing/);
  const insecure = await runScript({ GATEWAY_URL: "http://example.com", MCP_ACCESS_TOKEN: TOKEN });
  assert.equal(insecure.code, 2);
  assert.match(insecure.stderr, /must be HTTPS/);
  const badUrl = await runScript({ GATEWAY_URL: "https://", MCP_ACCESS_TOKEN: TOKEN });
  assert.equal(badUrl.code, 2);
  assert.match(badUrl.stderr, /not a valid URL/);
  const badTimeout = await runScript({ GATEWAY_URL: "https://example.com", MCP_ACCESS_TOKEN: TOKEN, LIVE_SMOKE_TIMEOUT_MS: "0" });
  assert.equal(badTimeout.code, 2);
  assert.match(badTimeout.stderr, /positive number/);
});
