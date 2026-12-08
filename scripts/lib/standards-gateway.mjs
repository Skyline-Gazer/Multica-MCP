#!/usr/bin/env node
// Gateway URL validation for the independent standards-client lane. Mirrors the
// qualification harness rules (isolated host only) but is intentionally a
// separate file so the §5 evidence lane shares no runtime code with the
// repository qualification harness.
export const STANDARDS_HOST = "multica-mcp-qualification.r7a.workers.dev";
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function resolveGateway(raw) {
  if (typeof raw !== "string" || !raw) throw new Error("missing gateway URL");
  let url;
  try { url = new URL(raw); } catch { throw new Error("invalid gateway URL"); }
  if (url.username || url.password) throw new Error("gateway URL must not contain credentials");
  if (url.search || url.hash) throw new Error("gateway URL must not contain query or fragment");
  if (url.pathname !== "/") throw new Error("gateway URL must not contain a path prefix");
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("gateway URL must be http(s)");
  if (LOOPBACK.has(url.hostname)) return url;
  if (url.protocol !== "https:") throw new Error("gateway must be HTTPS (HTTP only for loopback)");
  if (url.hostname !== STANDARDS_HOST) throw new Error(`gateway host must be ${STANDARDS_HOST}`);
  if (url.port !== "") throw new Error("gateway must use the default HTTPS port");
  return url;
}
