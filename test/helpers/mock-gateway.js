// Mock qualification gateway for runner regression tests. Imported by tests only.
// MCP behaves like the deployed handler: SSE replies, session header, protocol
// header and Accept checks. `faults` injects specific failure modes.
import http from "node:http";
import { readFileSync } from "node:fs";

export const fixtures = {
  project_id: "11111111-1111-4111-8111-111111111111",
  issue_id: "33333333-3333-4333-8333-333333333333",
  agent_id: "44444444-4444-4444-8444-444444444444",
  skill_id: "55555555-5555-4555-8555-555555555555",
  workflow_id: "66666666-6666-4666-8666-666666666666",
  squad_id: "77777777-7777-4777-8777-777777777777",
  duplicate_issue_id: "88888888-8888-4888-8888-888888888888",
  child_issue_id: "99999999-9999-4999-8999-999999999999",
};
const P = fixtures.project_id;
const I = fixtures.issue_id;
const id = n => `aaaaaaa${n}-aaaa-4aaa-8aaa-aaaaaaaaaaaa`;

// Statuses exercise the serializer: formula prefix, literal backslash, null, missing.
export const ISSUES = [
  { id: I, identifier: "ABC-1", title: "One", status: "todo" },
  { id: id(2), identifier: "ABC-2", title: "Two", status: "-blocked" },
  { id: id(3), identifier: "ABC-3", title: "Three", status: "a\\b" },
  { id: id(4), identifier: "ABC-4", title: "Four", status: null },
  { id: id(5), identifier: "ABC-5", title: "Five" },
];
// Independently written expected TSV (not produced by any serializer helper).
export const TSV = [
  "# source\tmultica-cloud",
  "# observed_at\t2026-01-01T00:00:00.000Z",
  "# view\tcompact",
  "# returned_rows\t5",
  "identifier\tstatus",
  "ABC-1\ttodo",
  "ABC-2\t'-blocked",
  "ABC-3\ta\\\\b",
  "ABC-4\t\\N",
  "ABC-5\t\\M",
].join("\n") + "\n";

const rows = readFileSync("docs/audit/11_E2E_Qualification_Matrix.tsv", "utf8").trim().split(/\r?\n/).slice(1).map(line => line.split("\t"));
const routeOf = Object.fromEntries(rows.map(cells => [cells[2], cells[3]]));

function listEnvelope(items, limit, offset) {
  const page = items.slice(offset, offset + limit);
  return { items: page, limit, offset, returned: page.length, pagination: "upstream completeness unverified" };
}

export function startMock(faults = new Set(), options = {}) {
  const counters = new Map();
  const count = key => { counters.set(key, (counters.get(key) ?? 0) + 1); return counters.get(key); };
  const sessions = new Set();
  const log = [];

  function data(path, query, transport) {
    const limit = Number(query.get("limit") ?? 30);
    const offset = Number(query.get("offset") ?? 0);
    if (path === "/api/v1/projects") return [{ id: P, title: "Fixture" }];
    if (path === "/api/v1/issues") {
      let items = ISSUES;
      if (faults.has("statusless")) items = ISSUES.map(({ status, ...rest }) => rest);
      if (faults.has("full-page")) items = Array.from({ length: 50 }, (_, n) => ({ id: n === 0 ? I : id(n + 1), identifier: `ABC-${n + 1}`, title: `T${n + 1}`, status: "todo" }));
      if (faults.has("empty-list")) items = [];
      if (faults.has("list-missing-fixture")) items = ISSUES.slice(1);
      if (transport === "MCP" && faults.has("order")) items = [...items].reverse();
      if (transport === "REST" && limit === 1) {
        if (offset === 0 && faults.has("page0-empty")) return listEnvelope([], 1, 0);
        if (offset === 1 && faults.has("page1-empty")) return listEnvelope([], 1, 1);
        if (offset === 1 && faults.has("page1-oversized")) return { items: items.slice(1, 3), limit: 1, offset: 1, returned: 2, pagination: "upstream completeness unverified" };
        if (offset === 1 && faults.has("page1-repeat")) return { ...listEnvelope(items, 1, 0), offset: 1 };
        if (offset === 1 && faults.has("invalid-envelope")) return { records: [] };
        if (offset >= items.length && faults.has("tail-nonempty")) return { ...listEnvelope(items, 1, 0), offset };
        if (offset >= items.length && faults.has("tail-more")) return { items: [{ id: "tail-new", identifier: "TAIL-1", title: "Tail" }], limit: 1, offset, returned: 1, pagination: "upstream completeness unverified" };
        if (offset >= items.length && faults.has("tail-flap")) {
          const n = count("tail-flap");
          return n % 2 ? listEnvelope(items, 1, offset) : { items: [{ id: "tail-new", identifier: "TAIL-1", title: "Tail" }], limit: 1, offset, returned: 1, pagination: "upstream completeness unverified" };
        }
        if (offset >= items.length && faults.has("offset-ignored")) return { ...listEnvelope(items, 1, 0), offset };
      }
      if (transport === "MCP" && limit === 1 && offset === 1 && faults.has("mcp-offset-ignored")) return { ...listEnvelope(items, 1, 0), offset: 1 };
      if (transport === "REST" && limit === 50 && faults.has("list-unstable")) {
        const n = count("list50");
        return listEnvelope(n % 2 ? items : [...items].reverse(), limit, offset);
      }
      if (transport === "REST" && limit === 50 && faults.has("single-issue")) return listEnvelope(items.slice(0, 1), limit, offset);
      return listEnvelope(items, limit, offset);
    }
    if (path === `/api/v1/issues/${I}`) {
      let title = "Fixture";
      if (transport === "REST" && faults.has("unstable")) title = `v${count("issue")}`;
      if (transport === "REST" && faults.has("changed-once")) title = count("issue") === 1 ? "v1" : "v2";
      if (transport === "MCP" && faults.has("changed-once")) title = "v2";
      if (transport === "MCP" && faults.has("semantic")) title = "Different";
      return { id: I, identifier: "ABC-1", title };
    }
    if (path === `/api/v1/issues/${I}/duplicates`) return { duplicate_of: { id: fixtures.duplicate_issue_id }, duplicates: [{ id: fixtures.duplicate_issue_id }] };
    if (path === `/api/v1/issues/${I}/children`) {
      if (faults.has("child-reorder")) {
        const list = [{ id: fixtures.child_issue_id }, { id: fixtures.duplicate_issue_id }];
        // A shared counter makes the first REST read and first MCP read differ,
        // so the test exercises set semantics instead of comparing equal order.
        return count("children") % 2 === 1 ? list : [...list].reverse();
      }
      if (faults.has("child-vanish")) {
        const n = count(`children-${transport}`);
        return n === 1 ? [{ id: fixtures.child_issue_id }] : [];
      }
      return [{ id: fixtures.child_issue_id }];
    }
    if (path === `/api/v1/issues/${I}/active-task`) return [];
    if (path === `/api/v1/issues/${I}/comments`) return [{ id: "c1", body: "hello" }];
    if (path.startsWith(`/api/v1/issues/${I}/`)) return [];
    if (path === `/api/v1/projects/${P}`) return { id: P, title: "Fixture" };
    if (path === `/api/v1/projects/${P}/progress`) return { id: P, percent: 50 };
    if (path === `/api/v1/projects/${P}/activity`) return { items: [{ id: "e1", action: "created" }], next_cursor: transport === "MCP" && faults.has("cursor") ? "c-other" : "c-1" };
    if (path.startsWith(`/api/v1/projects/${P}/`)) return [];
    if (path === `/api/v1/agents/${fixtures.agent_id}/mcp-servers`) return [{ id: "srv", name: "Server", url: transport === "MCP" && faults.has("url") ? "https://other.example.test" : "https://mcp.example.test" }];
    if (["/api/v1/agents", "/api/v1/skills", "/api/v1/workflows", "/api/v1/runtimes", "/api/v1/squads", "/api/v1/issue-statuses"].includes(path)) return listEnvelope([], limit, offset);
    for (const [prefix, resource] of [["/api/v1/agents/", fixtures.agent_id], ["/api/v1/skills/", fixtures.skill_id], ["/api/v1/issue-workflows/", fixtures.workflow_id], ["/api/v1/squads/", fixtures.squad_id]]) {
      if (path === prefix + resource) return { id: resource, name: "Fixture" };
      if (path.startsWith(prefix + resource + "/")) return [];
    }
    return undefined;
  }

  // Reference URLs encode the target path and the issue time.
  const refs = new Map();
  function reference(path, ttlMs) {
    const name = `ref${refs.size + 1}`;
    refs.set(name, { path, expiresAt: Date.now() + ttlMs });
    return { url: `/api/v1/resources/${name}.json`, expires_at: new Date(Date.now() + ttlMs).toISOString(), expires_in: Math.round(ttlMs / 1000) };
  }

  function restHandle(path, query, transport) {
    if (path === "/api/v1/diagnostics") return [200, { configured: true, upstream: { account: { status: "PASS" }, projects: { status: "PASS" } } }];
    const match = /^\/api\/v1\/resources\/(ref\d+)\.json$/.exec(path);
    if (match) {
      const ref = refs.get(match[1]);
      if (!ref) return [400, { error: "invalid_reference" }];
      if (Date.now() >= ref.expiresAt) return [410, { error: transport === "MCP" ? options.mcpExpiredCode ?? options.expiredCode ?? "expired_reference" : options.expiredCode ?? "expired_reference" }];
      if (faults.has("empty-redemption") || (transport === "MCP" && faults.has("mcp-empty-redemption"))) return [200, { source: "multica-cloud", view: "compact", data: [] }];
      if (faults.has("arbitrary-success") || (transport === "MCP" && faults.has("mcp-arbitrary-success"))) return [200, { ok: true }];
      return [200, { source: "multica-cloud", view: "compact", data: data(ref.path, new URLSearchParams(), transport) }];
    }
    if (query.get("delivery") === "reference") return [200, { source: "multica-cloud", delivery: "reference", resource: reference(path, options.ttlMs ?? 900000) }];
    const value = data(path, query, transport);
    if (value === undefined) return [404, { error: "not_found" }];
    return [200, { source: "multica-cloud", observed_at: new Date().toISOString(), view: query.get("view") ?? "compact", data: value }];
  }

  function toolPath(name, args) {
    if (name === "list_issues" || name.startsWith("list_")) return routeOf[name];
    const target = args.issue_id ?? args.resource_id ?? args.project_id;
    return routeOf[name].replace("{id}", target);
  }

  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", chunk => (body += chunk));
    req.on("end", () => {
      log.push({ method: req.method, url: req.url, headers: req.headers });
      if (req.headers.authorization !== `Bearer ${"a".repeat(64)}`) { res.writeHead(401); return res.end(); }
      // Leave the response open so the client's own deadline decides the outcome.
      if (faults.has("hang")) return;
      if (req.method === "POST" && req.url === "/mcp") return mcp(req, res, JSON.parse(body));
      const url = new URL(req.url, "http://mock");
      const [status, payload] = restHandle(url.pathname, url.searchParams, "REST");
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(payload));
    });
  });

  function mcp(req, res, message) {
    const accept = req.headers.accept ?? "";
    if (!accept.includes("application/json") || !accept.includes("text/event-stream")) { res.writeHead(406); return res.end(); }
    if (message.method !== "initialize") {
      if (!sessions.has(req.headers["mcp-session-id"])) { res.writeHead(404); return res.end(); }
      if (req.headers["mcp-protocol-version"] !== "2025-11-25") { res.writeHead(400); return res.end(); }
    }
    if (message.id === undefined) { res.writeHead(faults.has("notification-reject") ? 400 : 202); return res.end(); }
    const reply = (result, headers = {}) => {
      res.writeHead(200, { "content-type": "text/event-stream", ...headers });
      res.end(`event: message\r\nid: x\r\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: message.id, result })}\r\n\r\n`);
    };
    const replyError = (code, text) => {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.end(`event: message\r\nid: x\r\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: message.id, error: { code, message: text } })}\r\n\r\n`);
    };
    if (message.method === "initialize") {
      const session = `s${sessions.size + 1}`;
      sessions.add(session);
      return reply({ protocolVersion: "2025-11-25", capabilities: {}, serverInfo: { name: "mock" } }, { "mcp-session-id": session });
    }
    // Reject unexpected methods and arguments so a client regression cannot pass
    // by sending a request the mock happens to ignore.
    if (message.method !== "tools/call") return replyError(-32601, `method not found: ${message.method}`);
    const { name, arguments: args } = message.params ?? {};
    if (name === "list_issues" && args?.format === "tsv" && (args.view !== "compact" || args.fields !== "identifier,status")) return replyError(-32602, "unexpected TSV arguments");
    if (name === "list_issues" && args.format === "tsv") {
      let text = TSV;
      if (faults.has("statusless")) text = ["# source\tmultica-cloud", "# observed_at\t2026-01-01T00:00:00.000Z", "# view\tcompact", "# returned_rows\t5", "identifier", ...ISSUES.map(row => row.identifier)].join("\n") + "\n";
      if (faults.has("list-missing-fixture")) text = TSV.replace("# returned_rows\t5", "# returned_rows\t4").replace("ABC-1\ttodo\n", "");
      if (faults.has("full-page")) text = ["# source\tmultica-cloud", "# observed_at\t2026-01-01T00:00:00.000Z", "# view\tcompact", "# returned_rows\t5", "identifier\tstatus", ...ISSUES.slice(0, 5).map((_, index) => `ABC-${index + 1}\ttodo`)].join("\n") + "\n";
      if (faults.has("tsv-header")) text = text.replace("identifier\tstatus", "id\tstatus");
      if (faults.has("tsv-extra")) text = text.replace("ABC-1\ttodo", "ABC-1\ttodo\textra");
      if (faults.has("tsv-status")) text = text.replace("ABC-1\ttodo", "ABC-1\tdone");
      if (faults.has("tsv-duplicate")) text = text.replace("ABC-2\t", "ABC-1\t");
      if (faults.has("tsv-null")) text = text.replace("ABC-4\t\\N", "ABC-4\t\\M");
      return reply({ content: [{ type: "text", text }] });
    }
    let status, payload;
    if (name === "fetch_resource") {
      [status, payload] = restHandle(args.url, new URLSearchParams(), "MCP");
    } else {
      const query = new URLSearchParams(Object.entries(args).filter(([key]) => !["issue_id", "resource_id", "project_id"].includes(key)).map(([k, v]) => [k, String(v)]));
      [status, payload] = restHandle(toolPath(name, args), query, "MCP");
    }
    return reply({ isError: status !== 200, content: [{ type: "text", text: JSON.stringify(payload) }] });
  }

  return new Promise(resolve => server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port, log, close: () => new Promise(done => server.close(done)) })));
}
