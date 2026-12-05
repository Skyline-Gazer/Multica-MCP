// Exercise the actual Wrangler bundle in native workerd, not a replacement REST entrypoint.
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {readFileSync,readdirSync} from "node:fs";
import {generateKeyPair,exportJWK,SignJWT} from "jose";
const require=createRequire(import.meta.url);
const fromWrangler=createRequire(require.resolve("wrangler"));
const {Miniflare,Response:MFResponse}=fromWrangler("miniflare");
const Reply=MFResponse??Response;
const cfg=JSON.parse(readFileSync("wrangler.jsonc","utf8"));
const P="11111111-1111-4111-8111-111111111111",I="33333333-3333-4333-8333-333333333333";
const key="a".repeat(64),pat="mul_test_dummy_only",origin="https://gateway.test",issuer="https://identity.test/",resource=origin+"/mcp/oauth";
const clientId="test-client";
const bindings={MULTICA_PAT:pat,MULTICA_WORKSPACE_ID:"example-team",MULTICA_PROJECT_ID:P,MCP_ACCESS_TOKEN:key,ENABLE_OAUTH:"true",OAUTH_RESOURCE:resource,OAUTH_ISSUER:issuer,OAUTH_JWKS_URL:issuer+".well-known/jwks.json",OAUTH_SUBJECT:"owner",OAUTH_CLIENT_ID:clientId};
const {publicKey,privateKey}=await generateKeyPair("RS256",{extractable:true});
const jwk={...await exportJWK(publicKey),kid:"test-key",alg:"RS256",use:"sig"};
const sign=async(sub="owner",scope="multica:read",aud=resource)=>new SignJWT({scope,azp:clientId}).setProtectedHeader({alg:"RS256",kid:"test-key",typ:"at+jwt"}).setIssuer(issuer).setSubject(sub).setAudience(aud).setIssuedAt().setExpirationTime("5m").sign(privateKey);
const token=await sign();
let upstream=0,jwks=0;
const json=x=>new Reply(JSON.stringify(x),{headers:{"content-type":"application/json"}});
const handler=async request=>{
 const u=new URL(request.url);
 if(u.href===bindings.OAUTH_JWKS_URL){
   jwks++;assert.equal(request.headers.get("authorization"),null);return json({keys:[jwk]});
 }
 assert.equal(u.origin,"https://api.multica.ai");assert.equal(request.method,"GET");
 assert.equal(request.headers.get("authorization"),"Bearer "+pat);
 assert.equal(request.headers.get("x-workspace-slug"),"example-team");
 upstream++;
 const issue={id:I,project_id:P,identifier:"DEMO-1",title:"Fixture",status:"todo",description:"full-only evidence"};
 if(u.pathname==="/api/agents/"+I+"/labels")return json({labels:[{id:I,name:"agent-label"}]});
 if(u.pathname==="/api/skills/"+I+"/labels")return json({labels:[{id:I,name:"skill-label"}]});
 if(u.pathname==="/api/issues/"+I+"/metadata")return json({metadata:{pipeline_status:"ready"}});
 if(u.pathname==="/api/issues/"+I+"/duplicates")return json({duplicate_of:{id:I,project_id:P},duplicates:[]});
 if(u.pathname==="/api/projects/"+P+"/progress")return json({completed:1,total:2});
 if(u.pathname==="/api/projects/"+P+"/activity")return json({entries:[{id:P,action:"updated",name:"Fixture"}],next_cursor:"next-page"});
 if(["/api/agents/"+I,"/api/agents/"+I+"/skills","/api/agents/"+I+"/mcp-servers","/api/agents/"+I+"/labels","/api/skills/"+I,"/api/skills/"+I+"/files","/api/skills/"+I+"/versions","/api/skills/"+I+"/labels","/api/issue-workflows/"+I,"/api/squads/"+I,"/api/squads/"+I+"/members"].includes(u.pathname))return json({id:I,name:"Fixture"});
 if(u.pathname==="/api/squads/"+I+"/briefs")return json({handoff_mode:"auto",briefs:[{id:I,name:"Fixture"}]});
if(u.pathname==="/api/projects/"+P)return json({project:{id:P,title:"Fixture project"}});
 if(["members","resources"].some(k=>u.pathname==="/api/projects/"+P+"/"+k))return json({items:[{id:P,name:"Fixture"}]});
 if(["/api/agents","/api/skills","/api/issue-workflows","/api/runtimes","/api/squads","/api/issue-statuses"].includes(u.pathname))return json({items:[{id:I,name:"Fixture"}]});
 if(u.pathname==="/api/projects")return json({projects:[{id:P,title:"Fixture project"}]});
 if(u.pathname==="/api/issues")return json({issues:[issue]});
 if(u.pathname==="/api/issues/"+I)return json(issue);
 if(u.pathname==="/api/issues/"+I+"/comments")return json({comments:[{id:I,content:"review evidence\n"+"x".repeat(1100)}]});
 if(["metadata","environments","pull-requests","duplicates","pinned-comments","subscribers"].some(k=>u.pathname==="/api/issues/"+I+"/"+k))return json({items:[{id:I,name:"Fixture"}]});
 if(u.pathname==="/api/issues/"+I+"/timeline")return json({timeline:[{id:I,type:"updated"}]});
if(u.pathname==="/api/issues/"+I+"/children")return json({data:[{id:I,project_id:P,title:"Child"}]});
 if(u.pathname==="/api/issues/"+I+"/labels")return json({labels:[{id:I,name:"priority"}]});
 if(u.pathname==="/api/issues/"+I+"/wakeups")return json({wakeups:[{id:I,issue_id:I,enabled:false,fire_count:2}]});
 if(u.pathname==="/api/issues/"+I+"/system-wakeups")return json({wakeups:[]});
 if(u.pathname==="/api/issues/"+I+"/active-task")return json({tasks:[]});
 return new Reply("unexpected",{status:404});
};
const entries=readdirSync("dist",{recursive:true}).filter(p=>typeof p==="string"&&/\.(js|mjs)$/.test(p));
const main=entries.includes("index.js")?"index.js":entries.length===1?entries[0]:null;
assert.ok(main,"cannot identify bundled Worker entry: "+entries.join(","));
const modules=Object.fromEntries(entries.map(p=>[p,{type:"esm",contents:readFileSync("dist/"+p,"utf8")}]));
const mf=new Miniflare({workers:[{config:{
 name:"mcp-smoke",compatibilityDate:cfg.compatibility_date,compatibilityFlags:cfg.compatibility_flags,
 manifest:{mainModule:main,modulesRoot:process.cwd()+"/dist",modules},
 env:Object.fromEntries(Object.entries(bindings).map(([k,value])=>[k,{type:"text",value}]))
},dev:{outboundService:{type:"fetcher",handler}}}]});
let sequence=0;
async function rpc(path,bearer,method,params={},version="2025-11-25"){
 const r=await mf.dispatchFetch(origin+path,{method:"POST",headers:{accept:"application/json, text/event-stream","content-type":"application/json","mcp-protocol-version":version,...(bearer?{authorization:"Bearer "+bearer}:{})},body:JSON.stringify({jsonrpc:"2.0",id:++sequence,method,params})});
 return r;
}
async function result(r){
 const body=await r.text();
 assert.equal(r.status,200,body.slice(0,500));
 let data;
 if(r.headers.get("content-type")?.includes("text/event-stream")){
  const messages=body.split(/\r?\n/).filter(x=>x.startsWith("data:")).map(x=>JSON.parse(x.slice(5).trim()));
  data=messages.find(x=>x.id===sequence);
 }else data=JSON.parse(body);
 assert.ok(data&&!data.error,JSON.stringify(data).slice(0,500));
 return data.result;
}
try{
 const meta=await mf.dispatchFetch(origin+"/.well-known/oauth-protected-resource/mcp/oauth");
 assert.equal(meta.status,200);assert.equal((await meta.json()).resource,resource);
 for(const bad of [undefined,key,await sign("other"),await sign("owner","multica:read",origin+"/wrong")]){
  const r=await rpc("/mcp/oauth",bad,"tools/list");
  assert.equal(r.status,401);assert.match(r.headers.get("www-authenticate"),/resource_metadata=/);
 }
 assert.equal((await rpc("/mcp/oauth",await sign("owner","other:read"),"tools/list")).status,403);
 assert.equal(upstream,0);
 for(const [path,bearer] of [["/mcp",key],["/mcp/oauth",token]]){
  const init=await result(await rpc(path,bearer,"initialize",{protocolVersion:"2025-11-25",capabilities:{},clientInfo:{name:"qualification",version:"1.0"}}));
  assert.equal(init.serverInfo.name,"multica-mcp");
  const version=init.protocolVersion;
  const listing=await result(await rpc(path,bearer,"tools/list",{},version));
  assert.deepEqual(listing.tools.map(x=>x.name).sort(),["fetch_resource","get_agent","get_agent_skills","get_agent_mcp_servers","get_agent_labels","get_skill","get_skill_files","get_skill_versions","get_skill_labels","get_workflow","get_squad","get_squad_members","get_squad_briefs","get_project","get_project_progress","get_project_activity","get_project_members","get_project_resources","get_active_task","get_issue_metadata","get_issue_environments","get_issue_pull_requests","get_issue_duplicates","get_issue_pinned_comments","get_issue_subscribers","list_agents","list_skills","list_workflows","list_runtimes","list_squads","list_issue_statuses","get_issue_timeline","get_issue_children","get_issue_labels","get_issue_wakeups","get_issue_system_wakeups","get_issue","get_issue_comments","get_issue_runs","get_issue_usage","list_issues","list_projects"].sort());
  for(const t of listing.tools){assert.equal(t.annotations.readOnlyHint,true);assert.equal(t.annotations.destructiveHint,false);}
  if(path.endsWith("/oauth"))for(const t of listing.tools)assert.deepEqual(t._meta?.securitySchemes,[{type:"oauth2",scopes:["multica:read"]}]);
  const call=async(name,args)=>{const v=await result(await rpc(path,bearer,"tools/call",{name,arguments:args},version));assert.ok(!v.isError,JSON.stringify(v).slice(0,500));return v.content[0].text;};
  const status=await call("list_issues",{view:"compact",format:"tsv",fields:"identifier,status"});
  const table=status.split(/\r?\n/).filter(line=>line.length&&!line.startsWith("# "));
  assert.deepEqual(table,["identifier\tstatus","DEMO-1\ttodo"]);
  const before=upstream;
  const ref=JSON.parse(await call("get_issue_comments",{issue_id:I,view:"full",format:"md",delivery:"reference"}));
  assert.equal(upstream,before);assert.equal(ref.summary.observation,"NOT_FETCHED");
  const report=await call("fetch_resource",{url:ref.resource.url});
  assert.match(report,/review evidence/);assert.ok(report.includes("x".repeat(1100)));
  const agent=JSON.parse(await call("get_agent",{resource_id:I,view:"compact"}));
  assert.equal(agent.data.id,I);
  const briefs=JSON.parse(await call("get_squad_briefs",{resource_id:I,view:"compact"}));
  assert.equal(briefs.data.items[0].name,"Fixture");
  const project=JSON.parse(await call("get_project",{project_id:P,view:"compact"}));
  assert.equal(project.data.id,P);
  const progress=JSON.parse(await call("get_project_progress",{project_id:P,view:"compact"}));
  assert.equal(progress.data.completed,1);
  const activity=JSON.parse(await call("get_project_activity",{project_id:P,view:"compact"}));
  assert.equal(activity.data.items[0].action,"updated");assert.equal(activity.data.next_cursor,"next-page");
  for(const operation of ["get_project_members","get_project_resources"]){
   const observed=JSON.parse(await call(operation,{project_id:P,view:"compact"}));
   assert.deepEqual(observed.data,[{id:P,name:"Fixture"}],operation+" compact envelope");
  }
  const resources=JSON.parse(await call("get_project_resources",{project_id:P,view:"full"}));
  assert.equal(resources.data.items[0].name,"Fixture");
  const metadata=JSON.parse(await call("get_issue_metadata",{issue_id:I,view:"compact"}));
  assert.equal(metadata.data.pipeline_status,"ready");
  const duplicates=JSON.parse(await call("get_issue_duplicates",{issue_id:I,view:"compact"}));
  assert.equal(duplicates.data.duplicate_of.id,I);
  const agents=JSON.parse(await call("list_agents",{view:"compact"}));
  assert.equal(agents.data.items[0].name,"Fixture");
  const agentLabels=JSON.parse(await call("get_agent_labels",{resource_id:I,view:"compact"}));
  assert.equal(agentLabels.data[0].name,"agent-label");
  const skillLabels=JSON.parse(await call("get_skill_labels",{resource_id:I,view:"compact"}));
  assert.equal(skillLabels.data[0].name,"skill-label");
  const timeline=JSON.parse(await call("get_issue_timeline",{issue_id:I,view:"compact"}));
  assert.equal(timeline.data[0].type,"updated");
  const labels=JSON.parse(await call("get_issue_labels",{issue_id:I,view:"compact"}));
  assert.equal(labels.data[0].name,"priority");
  const children=JSON.parse(await call("get_issue_children",{issue_id:I,view:"compact"}));
  assert.equal(children.data[0].id,I);
  const wakeups=JSON.parse(await call("get_issue_wakeups",{issue_id:I,view:"compact"}));
  assert.equal(wakeups.data[0].enabled,false);
  const idle=JSON.parse(await call("get_active_task",{issue_id:I,view:"compact"}));
  assert.deepEqual(idle.data,[]);
  console.log("MCP_TRANSPORT_PASS "+path+" protocol="+version);
 }
 assert.ok(jwks>0);
 assert.equal((await rpc("/mcp",token,"tools/list")).status,401);
 const rest=await mf.dispatchFetch(origin+"/api/v1/projects",{headers:{authorization:"Bearer "+token}});
 assert.equal(rest.status,401);
 console.log("MCP_RUNTIME_PASS: authenticated protocol, discovery, scoped tools, live references, no cross-lane credential reuse");
}finally{await mf.dispose();}
