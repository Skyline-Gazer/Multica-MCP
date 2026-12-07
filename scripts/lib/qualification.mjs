// Shared qualification helpers: gateway validation, one MCP/REST client, stable
// comparison, pagination and TSV contracts, and evidence aggregation.
// Test infrastructure only; never imported by the Worker bundle.

export const SUPPORTED_PROTOCOL_VERSIONS = Object.freeze(["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"]);
// Pin the complete hostname to the authorized qualification account. A wildcard
// account label would let an attacker-owned Worker receive the bearer token.
export const QUALIFICATION_HOST = "multica-mcp-qualification.r7a.workers.dev";
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
// Fixture IDs are interpolated into request paths; a non-UUID value could alter
// the path instead of naming a resource.
export const isUuid = value => typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

export class QualificationError extends Error {
  constructor(kind, message) {
    super(message);
    this.kind = kind;
  }
}
const qfail = (kind, message) => { throw new QualificationError(kind, message); };

// HTTPS for the isolated qualification Worker; plain HTTP only for loopback fixtures.
export function resolveGateway(raw) {
  if (typeof raw !== "string" || !raw) qfail("config", "missing gateway URL");
  let url;
  try { url = new URL(raw); } catch { qfail("config", "invalid gateway URL"); }
  if (url.username || url.password) qfail("config", "gateway URL must not contain credentials");
  if (url.search || url.hash) qfail("config", "gateway URL must not contain query or fragment");
  // Requests are root-relative, so a path prefix would silently target a
  // different deployment than the one the operator named.
  if (url.pathname !== "/") qfail("config", "gateway URL must not contain a path prefix");
  const loopback = LOOPBACK.has(url.hostname);
  if (url.protocol !== "https:" && url.protocol !== "http:") qfail("config", "gateway URL must be http(s)");
  // Loopback fixtures may use any port; they never leave the test host.
  if (loopback) return url;
  if (url.protocol !== "https:") qfail("config", "gateway must be HTTPS (HTTP only for loopback)");
  if (url.hostname !== QUALIFICATION_HOST) qfail("config", `gateway host must be ${QUALIFICATION_HOST}`);
  if (url.port !== "") qfail("config", "gateway must use the default HTTPS port");
  return url;
}

// SSE per WHATWG: an event is dispatched only by a blank line; CRLF, CR and LF line
// endings; multiple data lines join with "\n"; one optional space after the colon;
// the event type defaults to "message". A trailing single newline terminates the
// last line but is not the blank line that dispatches an event, so truncated
// streams never produce a message.
export function parseSse(text) {
  if (typeof text !== "string") return [];
  // A UTF-8 BOM is not part of the first field name; browsers and fetch decoders
  // may leave it in place, so strip exactly one leading U+FEFF.
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const events = [];
  let data = [];
  let event = "";
  const lines = text.split(/\r\n|\r|\n/);
  // split() emits one empty element for a trailing newline; drop that artifact so
  // "data: x\n" is not mistaken for a terminated event.
  if (lines.length && lines[lines.length - 1] === "") lines.pop();
  for (const line of lines) {
    if (line === "") {
      if (data.length) events.push({ event: event || "message", data: data.join("\n") });
      data = [];
      event = "";
      continue;
    }
    if (line.startsWith(":")) continue;
    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? "" : line.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    if (field === "data") data.push(value);
    else if (field === "event") event = value;
  }
  return events;
}

export class QualificationClient {
  constructor({ baseUrl, token, timeoutMs = 15000, maxResponseBytes = 8 * 1024 * 1024, fetchImpl = globalThis.fetch }) {
    if (!(baseUrl instanceof URL)) qfail("config", "baseUrl must be a validated URL");
    // A function is evaluated per request so a shared matrix deadline clamps
    // every request, including retries and multi-call contracts.
    if (typeof timeoutMs !== "function" && (!Number.isFinite(timeoutMs) || timeoutMs <= 0)) qfail("config", "invalid timeout");
    if (!Number.isInteger(maxResponseBytes) || maxResponseBytes <= 0) qfail("config", "invalid response size bound");
    Object.assign(this, { baseUrl, token, timeoutMs, maxResponseBytes, fetchImpl, session: null, protocol: null, sequence: 0, ready: false });
  }

  currentTimeout() {
    const value = typeof this.timeoutMs === "function" ? this.timeoutMs() : this.timeoutMs;
    if (!Number.isFinite(value) || value <= 0) qfail("config", "invalid timeout");
    return value;
  }

  // Read a bounded body incrementally. response.text() would buffer an
  // unbounded upstream response before any size check could run.
  async readBody(response) {
    if (!response.body) return "";
    const reader = response.body.getReader();
    const chunks = [];
    let total = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > this.maxResponseBytes) {
          await reader.cancel().catch(() => {});
          qfail("transport", `response exceeds ${this.maxResponseBytes} bytes`);
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock?.();
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return new TextDecoder().decode(bytes);
  }

  async request(path, init = {}, { auth = true } = {}) {
    const target = new URL(path, this.baseUrl);
    if (target.origin !== this.baseUrl.origin) qfail("config", "refusing cross-origin resource URL");
    const headers = { Accept: "application/json, text/event-stream", ...(auth ? { Authorization: `Bearer ${this.token}` } : {}), ...(init.headers ?? {}) };
    const timeout = this.currentTimeout();
    let response;
    try {
      response = await this.fetchImpl(target, { ...init, headers, redirect: "manual", signal: AbortSignal.timeout(timeout) });
    } catch (error) {
      if (error?.name === "TimeoutError" || error?.name === "AbortError") qfail("timeout", `request timed out after ${timeout}ms`);
      qfail("transport", "transport failure");
    }
    let text;
    try {
      text = await this.readBody(response);
    } catch (error) {
      if (error instanceof QualificationError) throw error;
      if (error?.name === "TimeoutError" || error?.name === "AbortError") qfail("timeout", `request timed out after ${timeout}ms`);
      qfail("transport", "transport failure");
    }
    if (response.status >= 300 && response.status < 400) qfail("redirect", `redirect refused: ${response.status}`);
    return { status: response.status, headers: response.headers, type: (response.headers.get("content-type") ?? "").toLowerCase(), text };
  }

  // Raw REST read: status plus parsed JSON when the body is JSON.
  async restRaw(path) {
    const { status, text } = await this.request(path, {}, {});
    let json;
    try { json = JSON.parse(text); } catch { json = undefined; }
    return { status, text, json };
  }

  async rest(path) {
    const { status, json } = await this.restRaw(path);
    if (status !== 200) qfail("http", `REST HTTP ${status}`);
    if (json === undefined) qfail("malformed", "REST returned invalid JSON");
    return json;
  }

  async rpc(method, params, { notification = false } = {}) {
    const id = notification ? undefined : ++this.sequence;
    const body = notification ? { jsonrpc: "2.0", method, params } : { jsonrpc: "2.0", id, method, params };
    const headers = { "Content-Type": "application/json" };
    if (this.protocol) headers["MCP-Protocol-Version"] = this.protocol;
    if (this.session) headers["Mcp-Session-Id"] = this.session;
    const { status, headers: responseHeaders, type, text } = await this.request("/mcp", { method: "POST", headers, body: JSON.stringify(body) });
    const session = responseHeaders.get("mcp-session-id");
    if (session) this.session = session;
    if (status === 404 && this.session) {
      // The session is unusable; clear it so later rows cannot silently reuse it.
      this.session = null;
      this.ready = false;
      qfail("session", `MCP ${method} session rejected`);
    }
    if (notification) {
      if (status !== 202) qfail("http", `MCP ${method} notification HTTP ${status}`);
      return null;
    }
    if (status !== 200) qfail("http", `MCP ${method} HTTP ${status}`);
    // Match the media type exactly; startsWith would accept application/jsonp
    // and text/event-stream-extra, neither of which is the negotiated type.
    const media = type.split(";")[0].trim();
    let messages;
    if (media === "text/event-stream") {
      // MCP JSON-RPC responses are carried only by `message` events; `ping` and any
      // other event types are ignored, so a response in the wrong event cannot pass.
      messages = parseSse(text)
        .filter(item => item.event === "message")
        .map(item => { try { return JSON.parse(item.data); } catch { return undefined; } });
    } else if (media === "application/json") {
      let parsed;
      try { parsed = JSON.parse(text); } catch { qfail("malformed", `MCP ${method} invalid JSON`); }
      messages = Array.isArray(parsed) ? parsed : [parsed];
    } else {
      qfail("malformed", `MCP ${method} unsupported content-type`);
    }
    // Exactly one reply may carry the request id. A duplicate success/error pair
    // must not resolve by event order.
    const matching = messages.filter(item => item && typeof item === "object" && Object.hasOwn(item, "id") && item.id === id);
    if (matching.length !== 1) qfail("malformed", `MCP ${method} ${matching.length === 0 ? "no response with matching id" : "duplicate responses with matching id"}`);
    const message = matching[0];
    if (message.jsonrpc !== "2.0") qfail("malformed", `MCP ${method} not JSON-RPC 2.0`);
    if (message.error) qfail("jsonrpc", `MCP ${method} error ${message.error.code ?? ""}`.trim());
    if (!Object.hasOwn(message, "result")) qfail("malformed", `MCP ${method} response has no result`);
    return message.result;
  }

  async initialize(clientName = "qualification") {
    const result = await this.rpc("initialize", { protocolVersion: SUPPORTED_PROTOCOL_VERSIONS[0], capabilities: {}, clientInfo: { name: clientName, version: "1" } });
    if (!SUPPORTED_PROTOCOL_VERSIONS.includes(result?.protocolVersion)) qfail("protocol", "unsupported negotiated protocolVersion");
    this.protocol = result.protocolVersion;
    await this.rpc("notifications/initialized", {}, { notification: true });
    this.ready = true;
    return result;
  }

  // Raw tools/call result, including isError results, for negative assertions.
  async callToolRaw(name, args) {
    if (!this.ready) qfail("protocol", "tools/call before initialization completed");
    const result = await this.rpc("tools/call", { name, arguments: args });
    if (!result || typeof result !== "object" || !Array.isArray(result.content)) qfail("malformed", `tool ${name} result has no content`);
    return result;
  }

  async callToolText(name, args) {
    const result = await this.callToolRaw(name, args);
    if (result.isError) qfail("tool", `tool ${name} isError`);
    const text = result.content.find(item => item?.type === "text")?.text;
    if (typeof text !== "string") qfail("malformed", `tool ${name} returned no text`);
    return text;
  }

  async callTool(name, args) {
    const text = await this.callToolText(name, args);
    try { return JSON.parse(text); } catch { qfail("malformed", `tool ${name} returned invalid JSON`); }
  }
}

// Canonical form: object keys sorted, array order preserved, no field removed.
export function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  return value;
}
export const sameData = (a, b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));

// Explicitly unordered relationship collections (children, duplicates) carry no
// meaningful element order. Only these operations compare as sets; ordered and
// paginated lists keep canonical()'s order-sensitive comparison. This is a scoped
// rule, never a global array sort and never a field-dropping normalizer.
export const UNORDERED_COLLECTION_TOOLS = Object.freeze(["get_issue_children", "get_issue_duplicates"]);
export function canonicalUnordered(value) {
  // Only the relationship collection itself is unordered. Arrays nested inside
  // each record (for example an ordered label or event list) keep their order.
  if (Array.isArray(value)) return value.map(canonical).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonicalUnordered(value[key])]));
  return value;
}
export const sameDataSet = (a, b) => JSON.stringify(canonicalUnordered(a)) === JSON.stringify(canonicalUnordered(b));

// Bracketed comparison. sample() returns { before, candidate, after } where
// before/after are two reads of the reference transport around the candidate read.
// - unstable bracket (before != after): data changed; retry up to `attempts`.
// - stable bracket: check(before, candidate) decides PASS or FAIL immediately.
// No atomic upstream snapshot exists; persistent instability is BLOCKED_DATA_CHANGED.
export async function stableCompare({ sample, check, stableKey = value => value, same = sameData, attempts = 3, pause = 1000 }) {
  if (!Number.isInteger(attempts) || attempts < 1) qfail("config", "attempts must be a positive integer");
  if (!Number.isFinite(pause) || pause < 0) qfail("config", "pause must be a finite nonnegative number");
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    let observed;
    try {
      observed = await sample(attempt);
    } catch (error) {
      return { status: "FAIL", attempts: attempt, reason: error.message, ...(error?.kind ? { kind: error.kind } : {}) };
    }
    const { before, candidate, after } = observed;
    if (!same(stableKey(before), stableKey(after))) {
      lastError = "reference data changed during comparison";
      if (attempt < attempts && pause > 0) await new Promise(resolve => setTimeout(resolve, pause));
      continue;
    }
    try {
      const detail = check(before, candidate);
      return { status: "PASS", attempts: attempt, ...(detail ? { detail } : {}) };
    } catch (error) {
      return { status: error?.status ?? "FAIL", attempts: attempt, reason: error.message };
    }
  }
  return { status: "BLOCKED_DATA_CHANGED", attempts, reason: lastError };
}

export function semanticCheck(before, candidate, { unordered = false } = {}) {
  const equal = unordered ? sameDataSet(before, candidate) : sameData(before, candidate);
  if (!equal) throw new Error(unordered ? "REST/MCP collection members differ for a stable fixture" : "REST/MCP data differ for a stable fixture");
}

// list_issues compact envelope: { items, limit, offset, returned, pagination }.
export function listEnvelope(body, { limit, offset }) {
  const data = body?.data;
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("list envelope missing data object");
  if (!Array.isArray(data.items)) throw new Error("list envelope missing items array");
  if (data.limit !== limit || data.offset !== offset) throw new Error(`list envelope limit/offset mismatch (${limit}/${offset})`);
  if (data.returned !== data.items.length) throw new Error("list envelope returned count mismatch");
  if (typeof data.pagination !== "string" || !data.pagination) throw new Error("list envelope missing pagination disclosure");
  if (data.items.length > limit) throw new Error(`page exceeds limit ${limit}`);
  if (data.items.some(item => !item || typeof item !== "object" || typeof item.id !== "string" || !item.id)) throw new Error("list item without id");
  return data.items;
}

export const PAGINATION_BASELINE_LIMIT = 50;
const blockedFixture = message => Object.assign(new Error(message), { status: "BLOCKED_FIXTURE" });

// Pages are fetched with limit=1 at offsets 0 and 1, plus the page immediately after
// the observed baseline (including offset 50 for a full baseline). A short baseline
// does not prove upstream completeness: only an independent fixture inventory turns
// an empty tail into a verified-complete observation.
export function paginationCheck(baseline, pages, { expectedCount = null } = {}) {
  const normalize = value => String(value).toLowerCase();
  const ids = baseline.map(item => normalize(item.id));
  if (new Set(ids).size !== ids.length) throw new Error("baseline contains duplicate issue ids");
  if (ids.length < 2) throw blockedFixture("fixture project needs at least two issues to verify pagination");
  const [page0, page1] = [pages.page0, pages.page1];
  if (page0.length !== 1) throw new Error(`first page has ${page0.length} records; expected 1`);
  if (page1.length !== 1) throw new Error(`second page has ${page1.length} records; expected 1`);
  if (normalize(page0[0].id) !== ids[0]) throw new Error("first page record does not match baseline position 0");
  if (normalize(page1[0].id) === normalize(page0[0].id)) throw new Error("second page repeats the first record");
  if (normalize(page1[0].id) !== ids[1]) throw new Error("second page record does not match baseline position 1");
  if (!Array.isArray(pages.tail)) throw new Error("page after the observed baseline was not fetched");
  if (pages.tail.length > 1) throw new Error(`page after the baseline has ${pages.tail.length} records; expected at most 1`);
  const baselineIds = new Set(ids);
  if (pages.tail.some(item => baselineIds.has(normalize(item.id)))) throw new Error("page after the baseline repeats a baseline record");
  let completeness;
  if (expectedCount !== null) {
    if (!Number.isInteger(expectedCount) || expectedCount < 2) throw new Error("invalid expected fixture issue count");
    if (expectedCount > PAGINATION_BASELINE_LIMIT) {
      // The gateway caps a page at 50 records, so one baseline plus one probe
      // cannot enumerate a larger inventory. Verify the boundary and report the
      // bounded observation rather than claiming full enumeration.
      if (ids.length !== PAGINATION_BASELINE_LIMIT) throw new Error(`baseline has ${ids.length} records; expected a full page of ${PAGINATION_BASELINE_LIMIT}`);
      if (!pages.tail.length) throw new Error(`fixture inventory has ${expectedCount} records but the page after ${PAGINATION_BASELINE_LIMIT} is empty`);
      completeness = "PARTIAL_INVENTORY";
    } else {
      if (ids.length !== expectedCount) throw new Error(`baseline has ${ids.length} records; fixture inventory has ${expectedCount}`);
      if (pages.tail.length) throw new Error("page after the baseline has records beyond the fixture inventory");
      completeness = "VERIFIED_COMPLETE";
    }
  } else {
    completeness = pages.tail.length ? "MORE_DATA" : "UNVERIFIED";
  }
  return { baseline_count: ids.length, tail: pages.tail.length ? "NONEMPTY" : "EMPTY", completeness };
}

// Independent statement of the serializer contract in src/delivery.js (scalar + tsv):
// undefined -> \M, null -> \N, objects JSON-encoded, non-strings String(),
// strings: backslash doubled, \n \r \t named escapes, other C0/C1/U+2028/9 -> \uXXXX,
// and string cells starting (after optional whitespace) with = + - @ get a leading '.
export function expectedTsvCell(value) {
  if (value === undefined) return "\\M";
  if (value === null) return "\\N";
  const isString = typeof value === "string";
  let text = typeof value === "object" ? JSON.stringify(value) : String(value);
  if (isString || typeof value === "object") {
    let out = "";
    for (const char of text) {
      const code = char.codePointAt(0);
      if (char === "\\") out += "\\\\";
      else if (char === "\n") out += "\\n";
      else if (char === "\r") out += "\\r";
      else if (char === "\t") out += "\\t";
      else if (code <= 0x1f || (code >= 0x7f && code <= 0x9f) || code === 0x2028 || code === 0x2029) out += "\\u" + code.toString(16).padStart(4, "0");
      else out += char;
    }
    text = out;
  }
  return isString && /^\s*[=+\-@]/.test(text) ? "'" + text : text;
}

// Validate TSV output against the REST items it mirrors. The product serializer
// emits a requested column only when at least one row carries that field, so derive
// the expected columns from the fields actually present. An empty collection
// therefore legitimately produces metadata-only TSV with no header.
export function tsvCheck(restItems, tsvText, fields = ["identifier", "status"], expected = null) {
  if (typeof tsvText !== "string" || !tsvText.endsWith("\n")) throw new Error("TSV must end with a newline");
  const lines = tsvText.slice(0, -1).split("\n");
  if (lines.some(line => line.includes("\r"))) throw new Error("TSV contains raw carriage return");
  const meta = new Map();
  while (lines.length && lines[0].startsWith("# ")) {
    const cells = lines.shift().slice(2).split("\t");
    if (cells.length !== 2) throw new Error("TSV metadata line must have two cells");
    if (meta.has(cells[0])) throw new Error(`duplicate TSV metadata ${cells[0]}`);
    meta.set(cells[0], cells[1]);
  }
  // Observation metadata is part of the transport contract. Callers may assert
  // fixed values, or `true` to require a parseable timestamp.
  if (expected) {
    for (const [key, value] of Object.entries(expected)) {
      const observed = meta.get(key);
      if (value === true) {
        // Date.parse alone accepts non-ISO strings; require the product's ISO
        // 8601 UTC shape before accepting the observation timestamp.
        if (observed === undefined || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(observed) || !Number.isFinite(Date.parse(observed))) throw new Error(`TSV metadata ${key} is missing or not an ISO timestamp`);
      } else if (observed !== value) {
        throw new Error(`TSV metadata ${key} is ${observed ?? "missing"}; expected ${value}`);
      }
    }
  }
  if (meta.get("returned_rows") !== String(restItems.length)) throw new Error("TSV returned_rows differs from REST");
  if (!restItems.length) {
    if (lines.length) throw new Error("TSV has rows for an empty REST list");
    return { rows: 0 };
  }
  const columns = fields.filter(field => restItems.some(item => item && typeof item === "object" && Object.hasOwn(item, field)));
  if (!columns.length) {
    if (lines.length) throw new Error("TSV has rows but no requested column is present in REST");
    return { rows: 0 };
  }
  const header = lines.shift();
  if (header !== columns.join("\t")) throw new Error("TSV header differs from the columns present in REST");
  if (lines.length !== restItems.length) throw new Error("TSV row count differs from REST");
  const seen = new Set();
  lines.forEach((line, index) => {
    const cells = line.split("\t");
    if (cells.length !== columns.length) throw new Error(`TSV row ${index + 1} has ${cells.length} cells; expected ${columns.length}`);
    const item = restItems[index];
    if (columns.includes("identifier")) {
      const identifier = item?.identifier;
      if (typeof identifier !== "string" || !identifier) throw new Error(`REST item ${index + 1} has no identifier`);
      if (seen.has(identifier)) throw new Error("duplicate identifier");
      seen.add(identifier);
    }
    columns.forEach((field, column) => {
      const expected = expectedTsvCell(Object.hasOwn(item, field) ? item[field] : undefined);
      if (cells[column] !== expected) throw new Error(`TSV ${field} differs from REST at row ${index + 1}`);
    });
  });
  return { rows: lines.length };
}

// ---------- Aggregate evidence validation ----------

const NEGATIVE_IDS = ["NEG-01", "NEG-02", "NEG-03", "NEG-04", "NEG-05", "NEG-06", "NEG-07", "NEG-08"];
export const CONTROLLED_IDS = Object.freeze(["NEG-10", "NEG-11", "NEG-12a", "NEG-12b", "NEG-12c", "NEG-12d", "NEG-12e", "NEG-12f", "NEG-12g", "NEG-12h"]);

function exactlyOnce(results, ids, label, problems) {
  if (!Array.isArray(results)) { problems.push(`${label}: results missing`); return; }
  const counts = new Map();
  for (const row of results) counts.set(row?.id, (counts.get(row?.id) ?? 0) + 1);
  for (const id of ids) {
    const count = counts.get(id) ?? 0;
    if (count !== 1) problems.push(`${label}: ${id} appears ${count} times`);
  }
  for (const id of counts.keys()) if (!ids.includes(id)) problems.push(`${label}: unexpected result ${id}`);
  for (const row of results) if (ids.includes(row?.id) && row.status !== "PASS") problems.push(`${label}: ${row.id} is ${row.status}`);
}

// matrix: [{ matrix_id, transports: [...] }] from docs/audit/11_E2E_Qualification_Matrix.tsv
export function validateEvidence({ matrix, results, negative, controlled, expired, sha, runAttempt = null }) {
  const problems = [];
  const specs = Array.isArray(matrix) ? matrix : [];
  // Zero rows would make every expected count vacuously complete.
  if (!specs.length) problems.push("matrix spec is empty");
  const artifacts = { "qualification-results.json": results, "qualification-negative.json": negative, "controlled-negative.json": controlled, "expired-reference.json": expired };
  // Evidence without an expected commit cannot be attributed to a candidate.
  if (typeof sha !== "string" || !sha) problems.push("expected commit SHA is required");
  for (const [name, value] of Object.entries(artifacts)) {
    if (!value || typeof value !== "object") problems.push(`${name}: missing or not JSON`);
    else if (sha && value.git_sha !== sha) problems.push(`${name}: git_sha ${value.git_sha} != ${sha}`);
    if (runAttempt !== null && value && typeof value === "object" && value.run_attempt !== runAttempt) problems.push(`${name}: run_attempt ${value.run_attempt ?? "missing"} != ${runAttempt}`);
  }
  let rest = 0, mcp = 0;
  if (results && typeof results === "object") {
    if (results.plan_only) problems.push("qualification-results.json: plan-only output");
    const rows = Array.isArray(results.results) ? results.results : [];
    const byId = new Map();
    for (const row of rows) {
      if (byId.has(row?.matrix_id)) problems.push(`matrix: duplicate ${row?.matrix_id}`);
      byId.set(row?.matrix_id, row);
    }
    for (const id of byId.keys()) if (!specs.some(spec => spec.matrix_id === id)) problems.push(`matrix: unexpected ${id}`);
    for (const spec of specs) {
      const row = byId.get(spec.matrix_id);
      if (!row) { problems.push(`matrix: ${spec.matrix_id} missing`); continue; }
      if (row.status !== "PASS") problems.push(`matrix: ${spec.matrix_id} is ${row.status}`);
      const checks = Array.isArray(row.checks) ? row.checks : [];
      const passed = transport => checks.filter(check => check?.transport === transport && check.status === "PASS").length === 1;
      for (const transport of spec.transports) {
        if (passed(transport)) transport === "REST" ? rest++ : transport === "MCP" ? mcp++ : null;
        else problems.push(`matrix: ${spec.matrix_id} ${transport} check not PASS exactly once`);
      }
      if (spec.transports.includes("REST") && spec.transports.includes("MCP") && !passed("REST/MCP")) problems.push(`matrix: ${spec.matrix_id} semantic check missing`);
      if (spec.matrix_id === "E2E-02") for (const extra of ["TSV", "PAGINATION"]) if (!passed(extra)) problems.push(`matrix: E2E-02 ${extra} check missing`);
      if (checks.some(check => check?.status !== "PASS")) problems.push(`matrix: ${spec.matrix_id} has non-PASS checks`);
    }
  }
  if (negative && typeof negative === "object") exactlyOnce(negative.results, NEGATIVE_IDS, "negative", problems);
  if (controlled && typeof controlled === "object") exactlyOnce(controlled.results, CONTROLLED_IDS, "controlled", problems);
  if (expired && typeof expired === "object") {
    if (expired.id !== "NEG-09" || expired.status !== "PASS") problems.push(`expired: NEG-09 is ${expired.status}`);
    if (expired.pre_expiry?.rest !== 200 || expired.pre_expiry?.mcp !== "redeemed") problems.push("expired: pre-expiry redemption not verified on both transports");
    if (expired.post_expiry?.rest !== 410 || expired.post_expiry?.rest_error !== "expired_reference" || expired.post_expiry?.mcp_is_error !== true || expired.post_expiry?.mcp_error !== "expired_reference") problems.push("expired: post-expiry rejection not verified on both transports");
  }
  const expectedRest = specs.filter(spec => spec.transports.includes("REST")).length;
  const expectedMcp = specs.filter(spec => spec.transports.includes("MCP")).length;
  return { status: problems.length ? "FAIL" : "PASS", rest: `${rest}/${expectedRest}`, mcp: `${mcp}/${expectedMcp}`, problems };
}

export function readMatrix(text) {
  const lines = text.replace(/(?:\r?\n)+$/, "").split(/\r?\n/);
  const header = lines.shift().split("\t");
  if (!lines.length || (lines.length === 1 && lines[0] === "")) throw new Error("matrix spec has no data rows");
  return lines.map(line => {
    const cells = line.split("\t");
    const row = Object.fromEntries(header.map((key, index) => [key, cells[index]]));
    const transports = row.transports.split(",").map(value => value.trim()).filter(Boolean);
    // A row with no transport would silently require no checks and could pass.
    if (!transports.length) throw new Error(`matrix row ${row.matrix_id ?? "?"} has no transports`);
    for (const transport of transports) if (transport !== "REST" && transport !== "MCP") throw new Error(`matrix row ${row.matrix_id ?? "?"} has unknown transport ${transport}`);
    return { ...row, transports };
  });
}
