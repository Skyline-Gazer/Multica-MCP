#!/usr/bin/env node
// Deterministic governance gate. No secrets, no write scopes, no LLM polling.
// Usage: node scripts/governance-check.mjs [branch-route|review-closure]
import { execFileSync } from "node:child_process";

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

// A main-bound PR must originate from this repository's dev branch.
if (base === "main" && (headRepo !== repo || headRef !== "dev")) {
  fail(`main only accepts this repository's dev branch (head=${headRepo}:${headRef})`);
}

if (mode === "review-closure") {
  if (!pr) {
    fail("PR number is required");
  } else {
    const [owner, name] = repo.split("/");
    const current = JSON.parse(gh(["api", `repos/${repo}/pulls/${pr}`]));
    if (current.head.sha !== eventSha) {
      fail(`review evidence is stale: event ${eventSha?.slice(0, 8)} != current ${current.head.sha.slice(0, 8)}`);
    }

    const query = `query{repository(owner:"${owner}",name:"${name}"){pullRequest(number:${pr}){reviewThreads(first:100){nodes{isResolved path line}}}}}`;
    const threads = JSON.parse(gh(["api", "graphql", "-f", `query=${query}`]))
      .data.repository.pullRequest.reviewThreads.nodes;
    const unresolved = threads.filter(thread => !thread.isResolved);
    if (unresolved.length) {
      fail(`${unresolved.length} unresolved review thread(s): ${unresolved.map(t => `${t.path}:${t.line ?? "?"}`).join(", ")}`);
    }

    // Devin Review is enabled repository-wide. skipped/neutral/pending are not approval.
    const status = JSON.parse(gh(["api", `repos/${repo}/commits/${eventSha}/status`]));
    const devin = status.statuses.find(item => item.context === "Devin Review");
    if (!devin) fail("Devin Review has not reported on the current head");
    else if (devin.state !== "success") fail(`Devin Review state is ${devin.state}`);
  }
}

if (failures.length) {
  for (const failure of failures) console.log(`::error::${failure}`);
  process.exit(1);
}
console.log(`GOVERNANCE_PASS mode=${mode} sha=${(eventSha ?? "").slice(0, 8)}`);
