// Exercise the real Cloudflare workerd runtime with mocked outbound HTTP.
// Resolve Miniflare from the pinned Wrangler installation, not an independent version.
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {readFileSync} from "node:fs";
import {resolve} from "node:path";
const require=createRequire(import.meta.url);
const fromWrangler=createRequire(require.resolve("wrangler"));
const {Miniflare}=fromWrangler("miniflare");
const fromMiniflare=createRequire(fromWrangler.resolve("miniflare"));
const {MockAgent}=fromMiniflare("undici");
const cfg=JSON.parse(readFileSync("wrangler.jsonc","utf8"));
const P="11111111-1111-4111-8111-111111111111";
const key="a".repeat(64);
const mock=new MockAgent();
mock.disableNetConnect();
const origin=mock.get("https://api.multica.ai");
const opts={headers:{"content-type":"application/json"}};
origin.intercept({method:"GET",path:"/api/me",headers:{authorization:"Bearer mul_test_dummy_only","x-workspace-slug":"example-team"}}).reply(200,JSON.stringify({id:"account"}),opts);
origin.intercept({method:"GET",path:"/api/projects",headers:{authorization:"Bearer mul_test_dummy_only","x-workspace-slug":"example-team"}}).reply(200,JSON.stringify({projects:[{id:P,title:"Example"}]}),opts);
origin.intercept({method:"GET",path:"/api/projects"}).reply(302,"",{headers:{location:"https://example.invalid/secret"}});
const mf=new Miniflare({
 modules:true,
 scriptPath:resolve("scripts/runtime-worker.mjs"),
 modulesRoot:process.cwd(),
 modulesRules:[{type:"ESModule",include:["**/*.js","**/*.mjs"]}],
 compatibilityDate:cfg.compatibility_date,
 compatibilityFlags:cfg.compatibility_flags,
 bindings:{MULTICA_PAT:"mul_test_dummy_only",MULTICA_WORKSPACE_ID:"example-team",MULTICA_PROJECT_ID:P,MCP_ACCESS_TOKEN:key},
 fetchMock:mock
});
try {
 const request=(path)=>mf.dispatchFetch("https://gateway.test"+path,{headers:{authorization:"Bearer "+key}});
 const r=await request("/api/v1/diagnostics?probe=upstream");
 const j=await r.json();
 assert.equal(r.status,200);
 assert.deepEqual(j.upstream,{account:{status:"PASS"},projects:{status:"PASS"}});
 const redirected=await request("/api/v1/projects");
 assert.equal(redirected.status,502);
 assert.deepEqual(await redirected.json(),{error:"upstream_redirect_refused"});
 console.log("WORKER_RUNTIME_PASS: native fetch, slug header, account/project probe and redirect refusal");
} finally {await mf.dispose();}
