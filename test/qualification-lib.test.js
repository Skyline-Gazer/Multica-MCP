import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { QualificationClient, QualificationError, resolveGateway, parseSse, canonical, sameData, sameDataSet, stableCompare, semanticCheck, listEnvelope, paginationCheck, expectedTsvCell, tsvCheck, validateEvidence, readMatrix, CONTROLLED_IDS } from "../scripts/lib/qualification.mjs";

// ---------- G1: gateway validation and MCP client ----------

test("gateway: pinned qualification host, loopback HTTP, no remote ports", () => {
  assert.equal(resolveGateway("https://multica-mcp-qualification.r7a.workers.dev").hostname, "multica-mcp-qualification.r7a.workers.dev");
  assert.equal(resolveGateway("https://multica-mcp-qualification.r7a.workers.dev/").hostname, "multica-mcp-qualification.r7a.workers.dev");
  assert.equal(resolveGateway("http://127.0.0.1:8787").port, "8787");
  assert.equal(resolveGateway("http://localhost:8787").port, "8787");
  for (const bad of ["", "not a url", "http://multica-mcp-qualification.r7a.workers.dev", "https://multica-mcp.r7a.workers.dev", "https://multica-mcp-qualification.attacker.workers.dev", "https://multica-mcp-qualification.test.workers.dev", "https://multica-mcp-qualification.r7a.workers.dev:8443", "https://multica-mcp-qualification.r7a.workers.dev/prefix", "https://evil.example", "ftp://127.0.0.1", "https://u:p@multica-mcp-qualification.r7a.workers.dev", "http://127.0.0.1.evil.example"]) {
    assert.throws(() => resolveGateway(bad), QualificationError, bad);
  }
});

test("SSE parser: blank-line termination, CRLF/CR/LF, multi-line data, event names", () => {
  assert.deepEqual(parseSse("data: {\"a\":1}\r\n\r\n"), [{ event: "message", data: "{\"a\":1}" }]);
  assert.deepEqual(parseSse("event: m\rdata:{\"b\":2}\r\r"), [{ event: "m", data: "{\"b\":2}" }]);
  assert.deepEqual(parseSse(": ping\n\ndata: {\"c\":\ndata: 3}\n\n"), [{ event: "message", data: "{\"c\":\n3}" }]);
  assert.deepEqual(parseSse("event: ping\ndata: {}\n\n"), [{ event: "ping", data: "{}" }]);
  // A trailing single newline terminates the line, not the event.
  assert.deepEqual(parseSse("data: tail-without-blank-line"), []);
  assert.deepEqual(parseSse("data: tail\n"), []);
  assert.deepEqual(parseSse("data: tail\n\n"), [{ event: "message", data: "tail" }]);
  assert.deepEqual(parseSse("﻿data: {\"bom\":1}\n\n"), [{ event: "message", data: "{\"bom\":1}" }]);
});

function serve(handler) {
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", chunk => (body += chunk));
    req.on("end", () => handler(req, res, body ? JSON.parse(body) : null));
  });
  return new Promise(resolve => server.listen(0, "127.0.0.1", () => resolve({ server, url: new URL(`http://127.0.0.1:${server.address().port}`) })));
}
const close = server => new Promise(resolve => { server.closeAllConnections?.(); server.close(resolve); });
const client = (url, timeoutMs = 2000) => new QualificationClient({ baseUrl: url, token: "t", timeoutMs });
const kind = async (promise, expected) => assert.rejects(promise, error => error instanceof QualificationError && error.kind === expected);

function mcpServer({ format = "sse", notifyStatus = 202, idOffset = 0, protocol = "2025-11-25", seen = [], eventName = "message", terminate = true, pingFirst = false } = {}) {
  return serve((req, res, message) => {
    seen.push({ headers: req.headers, message });
    if (message.id === undefined) { res.writeHead(notifyStatus); return res.end(); }
    const result = message.method === "initialize" ? { protocolVersion: protocol } : { isError: true, content: [{ type: "text", text: "{\"error\":\"expired_reference\"}" }] };
    const payload = JSON.stringify({ jsonrpc: "2.0", id: message.id + idOffset, result });
    if (format === "json") { res.writeHead(200, { "content-type": "application/json", "mcp-session-id": "sess-1" }); return res.end(payload); }
    res.writeHead(200, { "content-type": "text/event-stream", "mcp-session-id": "sess-1" });
    const ping = pingFirst ? "event: ping\ndata: {}\n\n" : "";
    res.end(`${ping}event: ${eventName}\r\ndata: ${payload}\r\n${terminate ? "\r\n" : ""}`);
  });
}

test("MCP client: SSE and JSON, session + protocol + Accept on every request, raw tool errors preserved", async () => {
  for (const format of ["sse", "json"]) {
    const seen = [];
    const { server, url } = await mcpServer({ format, seen });
    try {
      const c = client(url);
      await c.initialize();
      const raw = await c.callToolRaw("fetch_resource", { url: "/x" });
      assert.equal(raw.isError, true);
      assert.equal(raw.content[0].text, "{\"error\":\"expired_reference\"}");
      await kind(c.callToolText("fetch_resource", { url: "/x" }), "tool");
      assert.equal(seen.length, 4);
      for (const { headers } of seen) assert.equal(headers.accept, "application/json, text/event-stream");
      for (const { headers } of seen.slice(1)) {
        assert.equal(headers["mcp-session-id"], "sess-1");
        assert.equal(headers["mcp-protocol-version"], "2025-11-25");
      }
    } finally { await close(server); }
  }
});

test("MCP client: non-message events and truncated SSE are rejected; ping is ignored", async () => {
  {
    const { server, url } = await mcpServer({ eventName: "response" });
    try { await kind(client(url).initialize(), "malformed"); } finally { await close(server); }
  }
  {
    const { server, url } = await mcpServer({ terminate: false });
    try { await kind(client(url).initialize(), "malformed"); } finally { await close(server); }
  }
  {
    const { server, url } = await mcpServer({ pingFirst: true });
    try {
      const result = await client(url).initialize();
      assert.equal(result.protocolVersion, "2025-11-25");
    } finally { await close(server); }
  }
});

test("MCP client: rejected notification, id mismatch and unsupported protocol fail", async () => {
  for (const [options, expected] of [[{ notifyStatus: 406 }, "http"], [{ idOffset: 1 }, "malformed"], [{ protocol: "1999-01-01" }, "protocol"]]) {
    const { server, url } = await mcpServer(options);
    try {
      const c = client(url);
      await kind(c.initialize(), expected);
      await kind(c.callToolRaw("fetch_resource", { url: "/x" }), "protocol");
    } finally { await close(server); }
  }
});

test("client: timeout, redirect, cross-origin and session rejection are distinct", async () => {
  const { server, url } = await serve((req, res) => {
    if (req.url === "/hang") return;
    if (req.url === "/redirect") { res.writeHead(302, { location: "http://127.0.0.2/" }); return res.end(); }
    res.writeHead(404); res.end();
  });
  try {
    await kind(client(url, 200).rest("/hang"), "timeout");
    await kind(client(url).rest("/redirect"), "redirect");
    await kind(client(url).rest("http://127.0.0.2/x"), "config");
    const c = client(url);
    c.session = "stale";
    c.ready = true;
    await kind(c.callToolRaw("x", {}), "session");
    assert.equal(c.session, null);
    assert.equal(c.ready, false);
  } finally { await close(server); }
});

test("client: a timeout provider is evaluated for every request", async () => {
  const { server, url } = await serve((req, res) => { if (req.url === "/hang") return; res.writeHead(404); res.end(); });
  try {
    let ms = 20;
    const c = new QualificationClient({ baseUrl: url, token: "t", timeoutMs: () => ms });
    await assert.rejects(c.rest("/hang"), /timed out after 20ms/);
    ms = 80;
    await assert.rejects(c.rest("/hang"), /timed out after 80ms/);
  } finally { await close(server); }
});

test("MCP client: duplicate ids, inexact media types and oversized bodies are rejected", async () => {
  const payload = JSON.stringify({ jsonrpc: "2.0", id: 1, result: { protocolVersion: "2025-11-25" } });
  {
    const { server, url } = await serve((req, res) => {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.end(`event: message\ndata: ${payload}\n\nevent: message\ndata: ${payload}\n\n`);
    });
    try { await kind(client(url).initialize(), "malformed"); } finally { await close(server); }
  }
  for (const contentType of ["application/jsonp", "text/event-stream-extra", "text/plain"]) {
    const { server, url } = await serve((req, res) => {
      res.writeHead(200, { "content-type": contentType });
      res.end(payload);
    });
    try { await kind(client(url).initialize(), "malformed"); } finally { await close(server); }
  }
  {
    const { server, url } = await serve((req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { protocolVersion: "2025-11-25", pad: "x".repeat(4096) } }));
    });
    try {
      const bounded = new QualificationClient({ baseUrl: url, token: "t", timeoutMs: 2000, maxResponseBytes: 64 });
      await kind(bounded.initialize(), "transport");
    } finally { await close(server); }
  }
});



test("canonical comparison keeps URLs, cursors and ordered array order; only explicit sets ignore order", () => {
  assert.ok(sameData({ a: 1, b: { c: 2, d: 3 } }, { b: { d: 3, c: 2 }, a: 1 }));
  assert.ok(!sameData({ url: "https://a.example" }, { url: "https://b.example" }));
  assert.ok(!sameData({ items: [], next_cursor: "c1" }, { items: [], next_cursor: "c2" }));
  // Ordered/paginated lists preserve order.
  assert.ok(!sameData([{ id: 1 }, { id: 2 }], [{ id: 2 }, { id: 1 }]));
  // Explicitly unordered relationship collections compare as sets.
  assert.ok(sameDataSet([{ id: 1 }, { id: 2 }], [{ id: 2 }, { id: 1 }]));
  assert.ok(!sameDataSet({ url: "https://a.example" }, { url: "https://b.example" }));
  assert.ok(!sameDataSet({ next_cursor: "c1" }, { next_cursor: "c2" }));
  // The relationship collection is a set, but arrays nested inside its records
  // keep their meaningful order.
  assert.ok(sameDataSet([{ id: 1, labels: ["a", "b"] }, { id: 2 }], [{ id: 2 }, { id: 1, labels: ["a", "b"] }]));
  assert.ok(!sameDataSet([{ id: 1, labels: ["a", "b"] }], [{ id: 1, labels: ["b", "a"] }]));
  assert.deepEqual(Object.keys(canonical({ z: 1, a: 1 })), ["a", "z"]);
});

test("stableCompare rejects invalid retry timing", async () => {
  for (const options of [{ pause: -1 }, { pause: NaN }, { attempts: 0 }, { attempts: 1.5 }]) {
    await assert.rejects(
      stableCompare({ ...options, sample: async () => ({ before: 1, candidate: 1, after: 1 }), check: () => {} }),
      error => error instanceof QualificationError && error.kind === "config",
    );
  }
});

test("stableCompare preserves a sample failure kind", async () => {
  const result = await stableCompare({ pause: 0, sample: async () => { throw new QualificationError("timeout", "slow"); }, check: () => {} });
  assert.deepEqual([result.status, result.kind], ["FAIL", "timeout"]);
});


test("stableCompare uses the unordered comparator for explicit sets", async () => {
  let n = 0;
  const sample = async () => {
    n += 1;
    const a = [{ id: "a" }, { id: "b" }];
    const b = [{ id: "b" }, { id: "a" }];
    return { before: n % 2 ? a : b, candidate: a, after: n % 2 ? b : a };
  };
  const ordered = await stableCompare({ pause: 0, sample, check: semanticCheck });
  assert.equal(ordered.status, "BLOCKED_DATA_CHANGED");
  n = 0;
  const unordered = await stableCompare({ pause: 0, sample, same: sameDataSet, check: (before, candidate) => semanticCheck(before, candidate, { unordered: true }) });
  assert.equal(unordered.status, "PASS");
  assert.equal(unordered.attempts, 1);
});

test("stableCompare: reproducible mismatch FAILs, moving fixture retries then BLOCKED_DATA_CHANGED", async () => {
  const fail = await stableCompare({ pause: 0, sample: async () => ({ before: { t: 1 }, candidate: { t: 2 }, after: { t: 1 } }), check: semanticCheck });
  assert.equal(fail.status, "FAIL");
  assert.equal(fail.attempts, 1);
  let n = 0;
  const moving = await stableCompare({ pause: 0, sample: async () => ({ before: { t: ++n }, candidate: { t: 0 }, after: { t: ++n } }), check: semanticCheck });
  assert.equal(moving.status, "BLOCKED_DATA_CHANGED");
  assert.equal(moving.attempts, 3);
  let m = 0;
  const settled = await stableCompare({ pause: 0, sample: async () => (++m === 1 ? { before: { t: 1 }, candidate: { t: 2 }, after: { t: 2 } } : { before: { t: 2 }, candidate: { t: 2 }, after: { t: 2 } }), check: semanticCheck });
  assert.deepEqual([settled.status, settled.attempts], ["PASS", 2]);
});

// ---------- G3: pagination ----------

const item = n => ({ id: `id-${n}` });
const env = (items, limit, offset, extra = {}) => ({ data: { items, limit, offset, returned: items.length, pagination: "upstream completeness unverified", ...extra } });

test("listEnvelope rejects missing, malformed and oversized envelopes", () => {
  assert.deepEqual(listEnvelope(env([item(1)], 1, 0), { limit: 1, offset: 0 }), [item(1)]);
  assert.throws(() => listEnvelope({ data: [] }, { limit: 1, offset: 0 }), /data object/);
  assert.throws(() => listEnvelope({ data: { records: [] } }, { limit: 1, offset: 0 }), /items/);
  assert.throws(() => listEnvelope({}, { limit: 1, offset: 0 }), /data object/);
  assert.throws(() => listEnvelope(env([item(1)], 1, 0), { limit: 1, offset: 1 }), /limit\/offset/);
  assert.throws(() => listEnvelope({ data: { items: [item(1), item(2)], limit: 1, offset: 0, returned: 2, pagination: "x" } }, { limit: 1, offset: 0 }), /exceeds/);
  assert.throws(() => listEnvelope({ data: { items: [item(1)], limit: 1, offset: 0, returned: 2, pagination: "x" } }, { limit: 1, offset: 0 }), /returned/);
  assert.throws(() => listEnvelope({ data: { items: [item(1)], limit: 1, offset: 0, returned: 1 } }, { limit: 1, offset: 0 }), /pagination/);
});

test("paginationCheck: positions, repeats, full-page boundary and completeness", () => {
  const base = [item(1), item(2), item(3)];
  assert.deepEqual(paginationCheck(base, { page0: [item(1)], page1: [item(2)], tail: [] }), { baseline_count: 3, tail: "EMPTY", completeness: "UNVERIFIED" });
  assert.deepEqual(paginationCheck(base, { page0: [item(1)], page1: [item(2)], tail: [] }, { expectedCount: 3 }), { baseline_count: 3, tail: "EMPTY", completeness: "VERIFIED_COMPLETE" });
  assert.deepEqual(paginationCheck(base, { page0: [item(1)], page1: [item(2)], tail: [item(9)] }), { baseline_count: 3, tail: "NONEMPTY", completeness: "MORE_DATA" });
  assert.throws(() => paginationCheck(base, { page0: [], page1: [item(2)], tail: [] }), /first page has 0/);
  assert.throws(() => paginationCheck(base, { page0: [item(1)], page1: [], tail: [] }), /second page has 0/);
  assert.throws(() => paginationCheck(base, { page0: [item(1)], page1: [item(2), item(3)], tail: [] }), /second page has 2/);
  assert.throws(() => paginationCheck(base, { page0: [item(1)], page1: [item(1)], tail: [] }), /repeats/);
  assert.throws(() => paginationCheck(base, { page0: [item(2)], page1: [item(3)], tail: [] }), /position 0/);
  assert.throws(() => paginationCheck(base, { page0: [item(1)], page1: [item(2)] }), /not fetched/);
  assert.throws(() => paginationCheck(base, { page0: [item(1)], page1: [item(2)], tail: [item(1)] }), /repeats a baseline/);
  assert.throws(() => paginationCheck(base, { page0: [item(1)], page1: [item(2)], tail: [] }, { expectedCount: 4 }), /fixture inventory/);
  assert.throws(() => paginationCheck(base, { page0: [item(1)], page1: [item(2)], tail: [item(9)] }, { expectedCount: 3 }), /beyond the fixture inventory/);
  assert.throws(() => paginationCheck([item(1)], { page0: [item(1)], page1: [], tail: [] }), error => error.status === "BLOCKED_FIXTURE");
  const full = Array.from({ length: 50 }, (_, n) => item(n));
  assert.deepEqual(paginationCheck(full, { page0: [item(0)], page1: [item(1)], tail: [] }), { baseline_count: 50, tail: "EMPTY", completeness: "UNVERIFIED" });
  assert.deepEqual(paginationCheck(full, { page0: [item(0)], page1: [item(1)], tail: [] }, { expectedCount: 50 }), { baseline_count: 50, tail: "EMPTY", completeness: "VERIFIED_COMPLETE" });
  assert.throws(() => paginationCheck(full, { page0: [item(0)], page1: [item(1)], tail: [item(0)] }), /repeats a baseline/);
  // Above the page cap, one baseline plus one probe verifies the boundary only.
  assert.deepEqual(paginationCheck(full, { page0: [item(0)], page1: [item(1)], tail: [item(50)] }, { expectedCount: 51 }), { baseline_count: 50, tail: "NONEMPTY", completeness: "PARTIAL_INVENTORY" });
  assert.throws(() => paginationCheck(full, { page0: [item(0)], page1: [item(1)], tail: [] }, { expectedCount: 51 }), /page after 50 is empty/);
  assert.throws(() => paginationCheck(base, { page0: [item(1)], page1: [item(2)], tail: [item(9)] }, { expectedCount: 51 }), /expected a full page of 50/);
  // UUID casing is not part of identity.
  assert.deepEqual(paginationCheck([{ id: "ABC" }, { id: "DEF" }, { id: "GHI" }], { page0: [{ id: "abc" }], page1: [{ id: "def" }], tail: [] }), { baseline_count: 3, tail: "EMPTY", completeness: "UNVERIFIED" });
});

// ---------- G4: TSV contract ----------

test("expectedTsvCell states the serializer contract independently", () => {
  const cases = [[undefined, "\\M"], [null, "\\N"], ["plain", "plain"], ["a\\b", "a\\\\b"], ["a\tb\nc\rd", "a\\tb\\nc\\rd"], ["=SUM(A1)", "'=SUM(A1)"], ["  +1", "'  +1"], ["-x", "'-x"], ["@x", "'@x"], ["\u0001", "\\u0001"], [3, "3"], [-1, "-1"], [true, "true"], [{ a: "\\" }, "{\"a\":\"\\\\\\\\\"}"]];
  for (const [value, expected] of cases) assert.equal(expectedTsvCell(value), expected, JSON.stringify(value));
});

test("tsvCheck enforces header, field count, ids, statuses, null vs missing", () => {
  const items = [{ identifier: "A-1", status: "todo" }, { identifier: "A-2", status: "a\\b" }, { identifier: "A-3", status: null }, { identifier: "A-4" }, { identifier: "A-5", status: "-x" }];
  const good = "# source\tmultica-cloud\n# observed_at\t2026-01-01T00:00:00.000Z\n# view\tcompact\n# returned_rows\t5\nidentifier\tstatus\nA-1\ttodo\nA-2\ta\\\\b\nA-3\t\\N\nA-4\t\\M\nA-5\t'-x\n";
  assert.deepEqual(tsvCheck(items, good), { rows: 5 });
  assert.deepEqual(tsvCheck(items, good, ["identifier", "status"], { source: "multica-cloud", view: "compact", observed_at: true }), { rows: 5 });
  assert.throws(() => tsvCheck(items, good, ["identifier", "status"], { source: "other" }), /metadata source/);
  assert.throws(() => tsvCheck(items, good.replace("2026-01-01T00:00:00.000Z", "not-a-date"), ["identifier", "status"], { observed_at: true }), /not an ISO timestamp/);
  assert.throws(() => tsvCheck(items, good.replace("2026-01-01T00:00:00.000Z", "January 1, 2026"), ["identifier", "status"], { observed_at: true }), /not an ISO timestamp/);
  const bad = {
    header: good.replace("identifier\tstatus", "id\tstatus"),
    extra: good.replace("A-1\ttodo", "A-1\ttodo\tx"),
    missing: good.replace("A-1\ttodo", "A-1"),
    duplicate: good.replace("A-2\t", "A-1\t"),
    nullVsMissing: good.replace("A-3\t\\N", "A-3\t\\M"),
    backslash: good.replace("a\\\\b", "a\\b"),
    formula: good.replace("'-x", "-x"),
    status: good.replace("todo", "done"),
    count: good.replace("# returned_rows\t5", "# returned_rows\t4"),
    rowMissing: good.replace("A-5\t'-x\n", ""),
  };
  for (const [name, text] of Object.entries(bad)) assert.throws(() => tsvCheck(items, text), Error, name);
  assert.deepEqual(tsvCheck([], "# returned_rows\t0\n"), { rows: 0 });
});

test("tsvCheck derives the columns actually present in the records", () => {
  // A statusless page legitimately emits only the identifier column.
  assert.deepEqual(tsvCheck([{ identifier: "A-1", state: "open" }], "# returned_rows\t1\nidentifier\nA-1\n"), { rows: 1 });
  // A column present in any row is emitted, with \M for cells missing it.
  assert.deepEqual(tsvCheck([{ identifier: "A-1", status: "todo" }, { identifier: "A-2" }], "# returned_rows\t2\nidentifier\tstatus\nA-1\ttodo\nA-2\t\\M\n"), { rows: 2 });
  // An empty collection produces metadata-only TSV: the serializer has no columns.
  assert.deepEqual(tsvCheck([], "# returned_rows\t0\n"), { rows: 0 });
  assert.throws(() => tsvCheck([], "# returned_rows\t0\nidentifier\tstatus\n"), /rows for an empty/);
  assert.throws(() => tsvCheck([{ identifier: "A-1", state: "open" }], "# returned_rows\t1\nidentifier\tstatus\nA-1\topen\n"), /header differs/);
});

// ---------- G6: aggregate evidence ----------

const matrix = [{ matrix_id: "E2E-01", transports: ["REST", "MCP"] }, { matrix_id: "E2E-02", transports: ["REST", "MCP"] }, { matrix_id: "E2E-43", transports: ["REST"] }];
const pass = transport => ({ transport, status: "PASS" });
function evidence() {
  const sha = "abc";
  return {
    matrix, sha,
    results: { git_sha: sha, results: [
      { matrix_id: "E2E-01", status: "PASS", checks: [pass("REST"), pass("MCP"), pass("REST/MCP")] },
      { matrix_id: "E2E-02", status: "PASS", checks: [pass("REST"), pass("MCP"), pass("REST/MCP"), pass("TSV"), pass("PAGINATION")] },
      { matrix_id: "E2E-43", status: "PASS", checks: [pass("REST")] },
    ] },
    negative: { git_sha: sha, results: ["01", "02", "03", "04", "05", "06", "07", "08"].map(n => ({ id: `NEG-${n}`, status: "PASS" })) },
    controlled: { git_sha: sha, results: CONTROLLED_IDS.map(id => ({ id, status: "PASS" })) },
    expired: { git_sha: sha, id: "NEG-09", status: "PASS", pre_expiry: { rest: 200, mcp: "redeemed" }, post_expiry: { rest: 410, rest_error: "expired_reference", mcp_is_error: true, mcp_error: "expired_reference" } },
  };
}

test("validateEvidence passes only a complete, consistent record", () => {
  const ok = validateEvidence(evidence());
  assert.deepEqual([ok.status, ok.rest, ok.mcp, ok.problems], ["PASS", "3/3", "2/2", []]);
  const mutations = {
    missingArtifact: e => { e.expired = undefined; },
    staleSha: e => { e.controlled.git_sha = "old"; },
    missingRow: e => { e.results.results.pop(); },
    duplicateRow: e => { e.results.results.push(e.results.results[0]); },
    blockedRow: e => { e.results.results[0].status = "BLOCKED_DATA_CHANGED"; },
    noSemantic: e => { e.results.results[0].checks.pop(); },
    noPagination: e => { e.results.results[1].checks.pop(); },
    missingSubcase: e => { e.controlled.results = e.controlled.results.filter(row => row.id !== "NEG-12h"); },
    duplicateNegative: e => { e.negative.results.push({ id: "NEG-01", status: "PASS" }); },
    blockedNegative: e => { e.negative.results[5].status = "BLOCKED_REQUIRED"; },
    expiredMcpUnverified: e => { delete e.expired.post_expiry.mcp_error; },
    expiredMcpNotError: e => { e.expired.post_expiry.mcp_is_error = false; },
    expiredMcpErrorFlagMissing: e => { delete e.expired.post_expiry.mcp_is_error; },
    planOnly: e => { e.results.plan_only = true; },
    // An empty matrix must never qualify: zero rows would make every count vacuously complete.
    emptyMatrix: e => { e.matrix = []; e.results.results = []; },
  };
  for (const [name, mutate] of Object.entries(mutations)) {
    const e = evidence();
    mutate(e);
    assert.equal(validateEvidence(e).status, "FAIL", name);
  }
  // Evidence cannot be accepted without an attributable commit.
  assert.equal(validateEvidence({ ...evidence(), sha: null }).status, "FAIL");
  // A run attempt, when expected, must agree across every artifact.
  const run = evidence();
  for (const artifact of [run.results, run.negative, run.controlled, run.expired]) artifact.run_attempt = 2;
  assert.equal(validateEvidence({ ...run, runAttempt: 2 }).status, "PASS");
  run.controlled.run_attempt = 3;
  assert.equal(validateEvidence({ ...run, runAttempt: 2 }).status, "FAIL");
});

test("readMatrix rejects rows with no or unknown transports", () => {
  const header = "matrix_id\ttool\troute\ttransports";
  assert.deepEqual(readMatrix(`${header}\nE2E-01\tlist_projects\t/api/v1/projects\tREST,MCP`)[0].transports, ["REST", "MCP"]);
  assert.throws(() => readMatrix(`${header}\nE2E-01\tlist_projects\t/api/v1/projects\t`), /no transports/);
  assert.throws(() => readMatrix(`${header}\nE2E-01\tlist_projects\t/api/v1/projects\tREST,GRPC`), /unknown transport/);
  assert.throws(() => readMatrix(""), /no data rows/);
  assert.throws(() => readMatrix(`${header}\n`), /no data rows/);
});

// Drift guard: the independently specified contract must agree with src/delivery.js.
test("expectedTsvCell agrees with the product TSV serializer", async () => {
  const { serialize } = await import("../src/delivery.js");
  const values = ["plain", "a\\b", "x\ty", "l1\nl2", "=1", " -2", "@a", "+b", "'q", "\u0007", " ", 0, -5, false, null, { k: "v\\" }];
  const items = values.map((value, index) => ({ k: `r${index}`, v: value })).concat([{ k: "missing" }]);
  const text = serialize({ source: "s", observed_at: "t", view: "compact", data: { items } }, "tsv", ["k", "v"]);
  const rows = text.trimEnd().split("\n").filter(line => !line.startsWith("# "));
  assert.equal(rows.shift(), "k\tv");
  assert.equal(rows.length, items.length);
  rows.forEach((row, index) => assert.equal(row, `${expectedTsvCell(items[index].k)}\t${expectedTsvCell(items[index].v)}`, JSON.stringify(items[index])));
});
