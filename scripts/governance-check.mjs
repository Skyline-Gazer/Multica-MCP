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

    // Devin Review is enabled repository-wide. pending/skipped/neutral are not approval.
    const statuses = JSON.parse(
      gh(["api", "--paginate", "--slurp", `repos/${repo}/commits/${eventSha}/statuses?per_page=100`])
    ).flat();
    const devin = statuses.find(item => item.context === "Devin Review");
    if (!devin) fail("Devin Review has not reported on the current head");
    else if (devin.state !== "success") fail(`Devin Review state is ${devin.state}`);
    else {
      const expected = new RegExp(`^https://app\\.devin\\.ai/review/${owner}/${name}/pull/${pr}$`, "i");
      if (!expected.test(devin.target_url ?? "")) fail(`Devin Review status target is not this PR: ${devin.target_url ?? "missing"}`);
    }

    // Re-read after the checks so a head or status advance cannot slip through.
    if (pull().head.sha !== eventSha) fail("PR head advanced while governance checks were running");
    const latest = JSON.parse(gh(["api", "--paginate", "--slurp", `repos/${repo}/commits/${eventSha}/statuses?per_page=100`]))
      .flat().find(item => item.context === "Devin Review");
    if (!latest || latest.state !== "success") fail(`Devin Review changed to ${latest?.state ?? "absent"} while checks were running`);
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
