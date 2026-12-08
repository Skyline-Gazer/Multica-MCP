#!/usr/bin/env node
// Deterministic governance gate. No secrets, no write scopes, no LLM polling.
// Usage: node scripts/governance-check.mjs [branch-route|review-closure]
import { execFileSync } from "node:child_process";

const MODES = new Set(["branch-route", "review-closure"]);
const mode = process.argv[2] ?? "review-closure";
const env = process.env;
const repo = env.GITHUB_REPOSITORY;
const pr = env.PR_NUMBER;
const base = env.BASE_REF;
const headRef = env.HEAD_REF;
const headRepo = env.HEAD_REPO;
const eventSha = env.HEAD_SHA;
const failures = [];
const fail = message => failures.push(message);

function gh(args) {
  return execFileSync("gh", args, { encoding: "utf8", env: { ...env, GH_TOKEN: env.GITHUB_TOKEN } }).trim();
}

function graphql(query) {
  return JSON.parse(gh(["api", "graphql", "-f", `query=${query}`]));
}

// gh api --jq may print compact or pretty-printed values. Accumulate lines
// until a complete JSON value parses so a multi-line object is not split.
function parseJsonValues(text) {
  const values = [];
  let buffer = "";
  for (const line of text.split("\n")) {
    buffer += (buffer ? "\n" : "") + line;
    if (!buffer.trim()) { buffer = ""; continue; }
    try {
      values.push(JSON.parse(buffer));
      buffer = "";
    } catch {
      // Not a complete value yet; keep accumulating.
    }
  }
  if (buffer.trim()) throw new Error("incomplete JSON output");
  return values;
}

function ghLines(args) {
  return parseJsonValues(gh(args));
}

if (!MODES.has(mode)) fail(`unsupported mode: ${mode}`);

// A main-bound PR must originate from this repository's dev branch.
if (base === "main" && (headRepo !== repo || headRef !== "dev")) {
  fail(`main only accepts this repository's dev branch (head=${headRepo}:${headRef})`);
}

function readUnresolved(owner, name) {
  let cursor = null;
  let unresolved = [];
  do {
    const after = cursor ? `,after:"${cursor}"` : "";
    const data = graphql(
      `query{repository(owner:"${owner}",name:"${name}"){pullRequest(number:${pr}){` +
        `reviewThreads(first:100${after}){pageInfo{hasNextPage endCursor} nodes{isResolved path line}}}}}`
    ).data.repository.pullRequest.reviewThreads;
    unresolved = unresolved.concat(data.nodes.filter(thread => !thread.isResolved));
    cursor = data.pageInfo.hasNextPage ? data.pageInfo.endCursor : null;
  } while (cursor);
  return unresolved;
}

if (mode === "review-closure") {
  if (!pr) {
    fail("PR number is required");
  } else {
    const [owner, name] = repo.split("/");
    const pull = () => JSON.parse(gh(["api", `repos/${repo}/pulls/${pr}`]));
    const current = pull();
    if (current.head.sha !== eventSha) {
      fail(`review evidence is stale: event ${eventSha?.slice(0, 8)} != current ${current.head.sha.slice(0, 8)}`);
    }

    const unresolved = readUnresolved(owner, name);
    if (unresolved.length) {
      fail(`${unresolved.length} unresolved review thread(s): ${unresolved.map(t => `${t.path}:${t.line ?? "?"}`).join(", ")}`);
    }

    // Review bots are advisory independent reviewers, not a required gate.
    // Record what the current head actually reports; pending, skipped, neutral
    // or missing results are never approval, but they do not fail this check.
    // The native ruleset remains the authoritative merge gate (test + threads).
    const advisory = ["Devin Review", "Sourcery review", "CodeRabbit"];
    // Evidence attached to another PR or repository must not be reported as this
    // PR's review. Status targets and check-run detail URLs must use the
    // reviewer's known host and name this repo and PR; check runs may instead
    // carry the PR in `pull_requests`.
    const advisoryHosts = {
      "Devin Review": ["app.devin.ai"],
      "Sourcery review": ["github.com", "sourcery.ai"],
      CodeRabbit: ["github.com", "app.coderabbit.ai"],
    };
    const attributedToPr = (url, context) => {
      if (typeof url !== "string") return false;
      try {
        const parsed = new URL(url);
        const host = parsed.hostname.toLowerCase();
        if (!(advisoryHosts[context] ?? []).includes(host)) return false;
        // GitHub returns the repository with its canonical casing, while some
        // reviewers link with a lowercase owner/name. Compare case-insensitively.
        const path = parsed.pathname.toLowerCase();
        const repository = `${owner}/${name}`.toLowerCase();
        return path.endsWith(`/${repository}/pull/${pr}`) || path.endsWith(`/${repository}/pulls/${pr}`);
      } catch { return false; }
    };
    const states = new Map();
    try {
      const statuses = ghLines([
        "api", "--paginate", `repos/${repo}/commits/${eventSha}/statuses?per_page=100`, "--jq", ".[]",
      ]);
      for (const item of statuses) {
        // Statuses are returned newest first; the first entry for a context is
        // the current one. A later older entry must not overwrite it.
        if (!advisory.includes(item.context) || states.has(item.context)) continue;
        states.set(item.context, attributedToPr(item.target_url, item.context) ? item.state : "unattributed");
      }
    } catch {
      for (const context of advisory) if (!states.has(context)) states.set(context, "unavailable");
    }
    try {
      const runs = ghLines([
        // `[]?` tolerates a page without a check_runs array instead of making
        // the whole lookup unavailable.
        "api", "--paginate", `repos/${repo}/commits/${eventSha}/check-runs?per_page=100&filter=latest`, "--jq", ".check_runs[]?",
      ]);
      for (const item of runs) {
        if (!advisory.includes(item.name)) continue;
        const numbers = Array.isArray(item.pull_requests) ? item.pull_requests.map(entry => entry?.number) : [];
        // When GitHub reports an explicit PR association, it is authoritative;
        // the detail URL is only a fallback for runs with no association.
        const attributed = numbers.length
          ? numbers.includes(Number(pr))
          : attributedToPr(item.details_url, item.name);
        const state = item.status !== "completed" ? "pending" : item.conclusion ?? "unknown";
        states.set(item.name, attributed ? state : "unattributed");
      }
    } catch {
      for (const context of advisory) if (!states.has(context)) states.set(context, "unavailable");
    }
    for (const context of advisory) console.log(`REVIEW_ADVISORY ${context}=${states.get(context) ?? "missing"}`);

    // Re-read after the checks so a head or thread advance cannot slip through.
    if (pull().head.sha !== eventSha) fail("PR head advanced while governance checks were running");
    const latestThreads = readUnresolved(owner, name);
    if (latestThreads.length) fail(`${latestThreads.length} review thread(s) opened while checks were running`);
    if (pull().head.sha !== eventSha) fail("PR head advanced after final checks");
  }
}

if (failures.length) {
  for (const failure of failures) console.log(`::error::${failure}`);
  process.exit(1);
}
console.log(`GOVERNANCE_PASS mode=${mode} sha=${(eventSha ?? "").slice(0, 8)}`);
