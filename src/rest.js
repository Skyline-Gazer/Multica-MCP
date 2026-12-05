import { authorized, configured, configurationDiagnostics, validClientSecret, execute, isId, upstreamError, probeUpstream, workerFetch } from "./core.js";
import { formats, deliveries, issueReference, readReference, serialize, contentTypes, byteLength, MAX_BYTES, TTL_SECONDS } from "./delivery.js";

export const routes = Object.freeze([
  {path:"/agents/{resource_id}", operation:"get_agent", fields:["id","name","title","status","state","version","enabled","created_at","updated_at"]},
  {path:"/agents/{resource_id}/skills", operation:"get_agent_skills", fields:["id","name","title","status","state","version","enabled","created_at","updated_at"]},
  {path:"/agents/{resource_id}/mcp-servers", operation:"get_agent_mcp_servers", fields:["id","name","title","type","url","command","status","state","version","enabled","created_at","updated_at"]},
  {path:"/agents/{resource_id}/labels", operation:"get_agent_labels", fields:["id","name","title","status","state","version","enabled","created_at","updated_at"]},
  {path:"/skills/{resource_id}", operation:"get_skill", fields:["id","name","title","status","state","version","enabled","created_at","updated_at"]},
  {path:"/skills/{resource_id}/files", operation:"get_skill_files", fields:["id","name","title","status","state","version","enabled","created_at","updated_at"]},
  {path:"/skills/{resource_id}/versions", operation:"get_skill_versions", fields:["id","name","title","status","state","version","enabled","created_at","updated_at"]},
  {path:"/skills/{resource_id}/labels", operation:"get_skill_labels", fields:["id","name","title","status","state","version","enabled","created_at","updated_at"]},
  {path:"/issue-workflows/{resource_id}", operation:"get_workflow", fields:["id","name","title","status","state","version","enabled","created_at","updated_at"]},
  {path:"/squads/{resource_id}", operation:"get_squad", fields:["id","name","title","status","state","version","enabled","created_at","updated_at"]},
  {path:"/squads/{resource_id}/members", operation:"get_squad_members", fields:["id","name","title","status","state","version","enabled","created_at","updated_at"]},
  {path:"/squads/{resource_id}/briefs", operation:"get_squad_briefs", fields:["member_type","member_id","is_leader","brief","role","name","id"]},
  {path:"/projects/{project_id}", operation:"get_project", fields:["id","project_id","name","title","status","state","progress","updated_at","created_at"]},
  {path:"/projects/{project_id}/progress", operation:"get_project_progress", fields:["id","project_id","completed","total","completed_count","total_count","scope_count","cancelled_count","percent","percentage","done","in_progress","estimate","estimated_completion","trend","segments","progress","updated_at","created_at"]},
  {path:"/projects/{project_id}/activity", operation:"get_project_activity", fields:["id","project_id","issue_id","action","actor","actor_id","name","title","type","status","state","created_at","updated_at"]},
  {path:"/projects/{project_id}/members", operation:"get_project_members", fields:["id","project_id","name","title","status","state","progress","updated_at","created_at"]},
  {path:"/projects/{project_id}/resources", operation:"get_project_resources", fields:["id","project_id","name","title","status","state","progress","updated_at","created_at"]},
  {path:"/agents", operation:"list_agents", list:true, fields:["id","name","status","runtime_id","updated_at"]},
  {path:"/skills", operation:"list_skills", list:true, fields:["id","name","title","version","updated_at"]},
  {path:"/workflows", operation:"list_workflows", list:true, fields:["id","name","title","updated_at"]},
  {path:"/runtimes", operation:"list_runtimes", list:true, fields:["id","name","status","updated_at"]},
  {path:"/squads", operation:"list_squads", list:true, fields:["id","name","title","updated_at"]},
  {path:"/issue-statuses", operation:"list_issue_statuses", list:true, fields:["id","name","type","updated_at"]},
  {path:"/projects", operation:"list_projects", fields:["id","title","name","status"]},
  {path:"/issues", operation:"list_issues", list:true, fields:["id","identifier","title","status","state","priority","updated_at","updatedAt"]},
  {path:"/project-snapshot", operation:"list_issues", list:true, snapshot:true, fields:["id","identifier","title","status","state","priority","updated_at","updatedAt"]},
  {path:"/issues/{issue_id}", operation:"get_issue", fields:["id","identifier","title","status","state","priority","updated_at","updatedAt"]},
  {path:"/issues/{issue_id}/comments", operation:"get_issue_comments", fields:["id","body","content","created_at","createdAt","updated_at","parent_id","parentId"]},
  {path:"/issues/{issue_id}/runs", operation:"get_issue_runs", fields:["id","status","state","model","provider","started_at","finished_at","created_at","updated_at","exit_code"]},
  {path:"/issues/{issue_id}/usage", operation:"get_issue_usage", fields:["id","model","provider","input_tokens","output_tokens","cache_read_tokens","thinking_tokens","cost_usd_ticks","uncosted_input_tokens","uncosted_output_tokens"]},
  {path:"/issues/{issue_id}/metadata", operation:"get_issue_metadata", fields:["id","issue_id","name","title","status","state","type","created_at","updated_at","url"]},
  {path:"/issues/{issue_id}/environments", operation:"get_issue_environments", fields:["id","issue_id","name","title","status","state","type","created_at","updated_at","url"]},
  {path:"/issues/{issue_id}/pull-requests", operation:"get_issue_pull_requests", fields:["id","issue_id","name","title","status","state","type","created_at","updated_at","url"]},
  {path:"/issues/{issue_id}/duplicates", operation:"get_issue_duplicates", fields:["id","issue_id","name","title","status","state","type","created_at","updated_at","url"]},
  {path:"/issues/{issue_id}/pinned-comments", operation:"get_issue_pinned_comments", fields:["id","issue_id","name","title","status","state","type","created_at","updated_at","url"]},
  {path:"/issues/{issue_id}/subscribers", operation:"get_issue_subscribers", fields:["id","issue_id","name","title","status","state","type","created_at","updated_at","url"]},
  {path:"/issues/{issue_id}/timeline", operation:"get_issue_timeline", fields:["action","id","issue_id","title","name","status","state","created_at","updated_at","content","type"]},
  {path:"/issues/{issue_id}/children", operation:"get_issue_children", fields:["id","issue_id","title","name","status","state","created_at","updated_at","content","type"]},
  {path:"/issues/{issue_id}/labels", operation:"get_issue_labels", fields:["id","issue_id","title","name","status","state","created_at","updated_at","content","type"]},
  {path:"/issues/{issue_id}/wakeups", operation:"get_issue_wakeups", fields:["id","issue_id","enabled","condition","target","fire_count","revision","created_at","updated_at"]},
  {path:"/issues/{issue_id}/system-wakeups", operation:"get_issue_system_wakeups", fields:["id","issue_id","enabled","condition","target","fire_count","revision","created_at","updated_at"]},
  {path:"/issues/{issue_id}/active-task", operation:"get_active_task", fields:["id","status","state","model","provider","started_at","updated_at"]}
]);

export function response(body,status=200,headers={}) {
  return Response.json(body,{status,headers:{"Cache-Control":"no-store","X-Content-Type-Options":"nosniff",...headers}});
}
const error=(code,status,headers)=>response({error:code},status,headers);
export async function guard(request,env,{diagnostics=false}={}) {
  if(request.headers.has("Origin")) return error("browser_origin_not_allowed",403);
  if(!validClientSecret(env.MCP_ACCESS_TOKEN)||env.MCP_ACCESS_TOKEN===env.MULTICA_PAT) return error("service_not_configured",503);
  if(!await authorized(request.headers.get("Authorization"),env.MCP_ACCESS_TOKEN))
    return error("unauthorized",401,{"WWW-Authenticate":"Bearer"});
  if(!diagnostics&&!configured(env)) return error("service_not_configured",503);
  return null;
}
function parseQuery(url,route) {
  const q=url.searchParams;
  const allowed=new Set(["view","fields","format","delivery",...(route.list?["limit","offset"]:[])]);
  for(const k of q.keys()) if(!allowed.has(k)||q.getAll(k).length!==1) throw Error("invalid_query");
  const view=q.get("view")??"compact";
  if(!["compact","full"].includes(view))throw Error("invalid_query");
  if(view==="full"&&q.has("fields"))throw Error("invalid_query");
  if(route.snapshot&&view==="full")throw Error("invalid_query");
  const fieldsExplicit=q.has("fields");
  const fields=fieldsExplicit?q.get("fields").split(","):route.fields;
  if(fields.some(f=>!route.fields.includes(f))||new Set(fields).size!==fields.length)throw Error("invalid_fields");
  const args={};
  if(route.list) {
    for(const [key,def,min,max] of [["limit",30,1,50],["offset",0,0,100000]]) {
      const s=q.get(key)??String(def);
      if(!/^\d+$/.test(s)||!Number.isSafeInteger(+s)||+s<min||+s>max)throw Error("invalid_query");
      args[key]=+s;
    }
  }
  const format=q.get("format")??"json",delivery=q.get("delivery")??"inline";
  if(!formats.includes(format)||!deliveries.includes(delivery))throw Error("invalid_query");
  return {view,fields,fieldsExplicit,args,format,delivery};
}
function selectRecord(record,fields) {
  if(!record||typeof record!=="object"||Array.isArray(record))throw Error("unsupported_compact_shape");
  const selected={};
  for(const key of fields) {
    if(!Object.hasOwn(record,key))continue;
    const v=record[key];
    if(v===null||["string","number","boolean"].includes(typeof v))
      selected[key]=typeof v==="string"&&v.length>1000?v.slice(0,1000)+"…":v;
  }
  if(!Object.keys(selected).length)throw Error("unsupported_compact_shape");
  return selected;
}
function scalarRecord(record) {
  if(!record||typeof record!=="object")throw Error("unsupported_compact_shape");
  const selected={};
  for(const [key,value] of Object.entries(record)) {
    if(value===null||["string","number","boolean"].includes(typeof value))
      selected[key]=typeof value==="string"&&value.length>1000?value.slice(0,1000)+"…":value;
  }
  if(!Object.keys(selected).length)throw Error("unsupported_compact_shape");
  return selected;
}
function progressPreview(record,fields,explicit) {
  let preview={};
  try{preview=selectRecord(record,fields);}catch{}
  for(const key of ["segments","trend"]) {
    if(!fields.includes(key))continue;
    const value=record?.[key];
    if(Array.isArray(value))preview[key]=value.map(item=>{try{return scalarRecord(item);}catch{return {};}});
  }
  if(Object.keys(preview).length)return preview;
  if(explicit)throw Error("unsupported_compact_shape");
  return {};
}
function compact(data,route,fields,explicit=false) {
  if(data===null)return null;
  if(route.list) {
    if(!Array.isArray(data?.items))throw Error("unsupported_compact_shape");
    const items=data.items.map(x=>selectRecord(x,fields));
    const envelope={items,limit:data.limit,offset:data.offset,returned:data.returned,pagination:data.pagination};
    if(route.snapshot) {
      const counts=Object.create(null);
      for(const row of data.items) {
        const s=typeof row.status==="string"?row.status:typeof row.state==="string"?row.state:"UNKNOWN";
        counts[s]=(counts[s]??0)+1;
      }
      return {...envelope,counts_on_returned_page:counts,scope:"returned_page_only"};
    }
    return envelope;
  }
  if(route.operation==="get_agent_mcp_servers"){
    const rows=data?.servers??data?.items??data?.data??data;
    const project=record=>{try{return selectRecord(record,fields);}catch{return {};}};
    return Array.isArray(rows)?rows.map(project):project(rows);
  }
  if(Array.isArray(data))return data.map(x=>selectRecord(x,fields));
  // Multica's active-task endpoint returns a tasks array, including an empty array
  // for inactive issues. Preserve multiplicity and reject malformed envelopes.
  if(route.operation==="get_active_task"&&data&&Object.hasOwn(data,"tasks")) {
    if(!Array.isArray(data.tasks))throw Error("unsupported_compact_shape");
    return data.tasks.map(x=>selectRecord(x,fields));
  }
  // Metadata is an arbitrary scalar map; duplicate/activity/brief envelopes keep their metadata.
  if(route.operation==="get_issue_metadata"){
    const map=data?.metadata??data;
    if(explicit)return selectRecord(map,fields);
    try{return scalarRecord(map);}catch{return {};}
  }
  if(route.operation==="get_issue_duplicates"){
    const envelope=data?.data&&!Array.isArray(data.data)?data.data:data;
    const list=Array.isArray(envelope?.duplicates)?envelope.duplicates:Array.isArray(envelope?.items)?envelope.items:Array.isArray(envelope?.data)?envelope.data:[];
    const project=record=>{try{return selectRecord(record,fields);}catch{return explicit?{}:(()=>{try{return scalarRecord(record);}catch{return {};}})();}};
    return {duplicate_of:envelope?.duplicate_of?project(envelope.duplicate_of):null,duplicates:list.map(project)};
  }
  if(route.operation==="get_project_progress"){
    const value=data?.progress??data;
    if(Array.isArray(value))return value.map(record=>progressPreview(record,fields,explicit));
    if(Array.isArray(data?.items))return data.items.map(record=>progressPreview(record,fields,explicit));
    if(Array.isArray(data?.data))return data.data.map(record=>progressPreview(record,fields,explicit));
    return progressPreview(value,fields,explicit);
  }
  if(route.operation==="get_squad_briefs"){
    const briefs=data?.briefs??data?.items??data?.data;
    if(!Array.isArray(briefs))throw Error("unsupported_compact_shape");
    return {items:briefs.map(x=>selectRecord(x,fields)),handoff_mode:data?.handoff_mode};
  }
  if(route.operation==="get_project_activity"){
    const entries=data?.entries??data?.activity??data?.items??data?.data;
    if(!Array.isArray(entries))throw Error("unsupported_compact_shape");
    return {items:entries.map(x=>selectRecord(x,fields)),next_cursor:data?.next_cursor};
  }
  const keys={get_squad_briefs:["briefs","items","data"],get_agent_mcp_servers:["servers","items","data"],get_agent_labels:["labels","items","data"],get_skill_labels:["labels","items","data"],get_agent_skills:["skills","items","data"],get_skill_files:["files","items","data"],get_skill_versions:["versions","items","data"],get_project_progress:["progress","items","data"],get_project_activity:["entries","activity","items","data"],get_project_members:["members","items","data"],get_project_resources:["resources","items","data"],get_issue_metadata:["metadata","items","data"],get_issue_environments:["environments","items","data"],get_issue_pull_requests:["pull_requests","items","data"],get_issue_duplicates:["duplicates","items","data"],get_issue_pinned_comments:["pinned_comments","items","data"],get_issue_subscribers:["subscribers","items","data"],get_issue_timeline:["timeline","entries","items","data"],get_issue_children:["issues","children","items","data"],get_issue_labels:["labels","items","data"],get_issue_wakeups:["wakeups","items","data"],get_issue_system_wakeups:["wakeups","system_wakeups","items","data"],get_issue_comments:["comments","items","data"],get_issue_runs:["runs","task_runs","items","data"],get_issue_usage:["usage","items","data"],get_active_task:["task","active_task","data"],list_agents:["agents","items","data"],list_skills:["skills","items","data"],list_workflows:["workflows","items","data"],list_runtimes:["runtimes","items","data"],list_squads:["squads","items","data"],list_issue_statuses:["statuses","items","data"]}[route.operation]??[];
  for(const key of keys) {
    if(!Object.hasOwn(data,key))continue;
    let value=data[key];
    if(value&&typeof value==="object"&&!Array.isArray(value)) {
      for(const nested of keys) if(Array.isArray(value[nested])){value=value[nested];break;}
    }
    if(value===null)return null;
    if(Array.isArray(value))return value.map(x=>selectRecord(x,fields));
    return selectRecord(value,fields);
  }
  return selectRecord(data,fields);
}

export function openapi() {
  const paths={};
  for(const route of routes) {
    const parameters=[{name:"format",in:"query",schema:{type:"string",enum:formats,default:"json"}},{name:"delivery",in:"query",description:"Inline data or authenticated short-lived live query reference (no upstream read until redeemed).",schema:{type:"string",enum:deliveries,default:"inline"}}];
    if(route.path.includes("{resource_id}"))parameters.push({name:"resource_id",in:"path",required:true,schema:{type:"string",format:"uuid"}});
    if(route.path.includes("{project_id}"))parameters.push({name:"project_id",in:"path",required:true,schema:{type:"string",format:"uuid"}});
    if(route.path.includes("{issue_id}"))parameters.push({name:"issue_id",in:"path",required:true,schema:{type:"string",format:"uuid"}});
    parameters.push({name:"view",in:"query",schema:{type:"string",enum:route.snapshot?["compact"]:["compact","full"],default:"compact"}},{name:"fields",in:"query",description:"Comma-separated compact scalar fields: "+route.fields.join(", ")+". Not valid with full view.",schema:{type:"string"}});
    if(route.list)parameters.push({name:"limit",in:"query",schema:{type:"integer",minimum:1,maximum:50,default:30}},{name:"offset",in:"query",schema:{type:"integer",minimum:0,maximum:100000,default:0}});
    const representations=Object.fromEntries(Object.values(contentTypes).map(t=>[t.split(";")[0],{schema:t.startsWith("application/json")?{type:"object"}:{type:"string"}}]));
    const responses={"200":{description:"Inline observation or reference manifest",content:representations}};
    for(const [status,description] of Object.entries({400:"Invalid input",401:"Authentication required",403:"Access denied",405:"Method not allowed",502:"Upstream failure or unsupported shape",503:"Unavailable"}))responses[status]={description};
    paths["/api/v1"+route.path]={get:{operationId:route.snapshot?"project_snapshot":route.operation,summary:route.snapshot?"Page-scoped issue counts and compact issue list":route.operation.replaceAll("_"," "),parameters,responses}};
  }
  paths["/api/v1/resources/{reference}"]={get:{operationId:"fetch_resource",summary:"Redeem an authenticated signed live query reference",parameters:[{name:"reference",in:"path",required:true,schema:{type:"string"},description:"Final path segment from resource.url, including extension."}],responses:{"200":{description:"Fresh data in requested format",content:Object.fromEntries(Object.values(contentTypes).map(t=>[t.split(";")[0],{schema:t.startsWith("application/json")?{type:"object"}:{type:"string"}}]))},"400":{description:"Invalid reference"},"401":{description:"Authentication required"},"403":{description:"Access denied"},"410":{description:"Expired reference"},"502":{description:"Upstream failure"}}}};
  paths["/api/v1/diagnostics"]={get:{operationId:"configuration_diagnostics",summary:"Authenticated configuration checks and optional fixed upstream probes; no secret values",parameters:[{name:"probe",in:"query",schema:{type:"string",enum:["upstream"]}}],responses:{"200":{description:"Local configuration status"},"401":{description:"Authentication required"},"403":{description:"Origin denied"},"503":{description:"Client credential missing or invalid"}}}};
  return {openapi:"3.1.0",info:{title:"Multica Gateway",version:"0.3.1",description:"Independent read-only gateway; native Multica API/CLI preferred for trusted clients."},servers:[{url:"/"}],security:[{bearerAuth:[]}],components:{securitySchemes:{bearerAuth:{type:"http",scheme:"bearer"}}},paths};
}

export async function handleRest(request,env,fetcher=workerFetch) {
  let url=new URL(request.url);
  const diagnostic=url.pathname==="/api/v1/diagnostics";
  const denied=await guard(request,env,{diagnostics:diagnostic});
  if(denied)return denied;
  if(request.method!=="GET")return error("method_not_allowed",405,{Allow:"GET"});
  if(diagnostic) {
    if(url.search&&url.search!=="?probe=upstream")return error("invalid_query",400);
    const valid=configured(env);
    const upstream=valid&&url.searchParams.get("probe")==="upstream"?await probeUpstream(env,fetcher):"NOT_TESTED";
    return response({version:"0.3.1",configured:valid,configuration:configurationDiagnostics(env),upstream});
  }
  if(url.pathname==="/openapi.json"||url.pathname==="/api/v1/openapi.json")return response(openapi());
  const prefix="/api/v1";
  if(!url.pathname.startsWith(prefix+"/"))return error("not_found",404);
  let redeemed=false;
  if(url.pathname.startsWith(prefix+"/resources/")){
    if(url.search)return error("invalid_query",400);
    try{
      const ref=await readReference(url.pathname,env);
      url=new URL(request.url);url.pathname=ref.path;url.search=ref.query;
      if(url.searchParams.get("format")!==ref.format||url.searchParams.get("delivery")!=="inline")return error("invalid_reference",400);
      redeemed=true;
    }catch(e){return error(e.message==="expired_reference"?"expired_reference":"invalid_reference",e.message==="expired_reference"?410:400);}
  }
  const path=url.pathname.slice(prefix.length);
  let match, route;
  for(const candidate of routes) {
    const pattern="^"+candidate.path.replace("{issue_id}","([^/]+)").replace("{project_id}","([^/]+)").replace("{resource_id}","([^/]+)")+"$";
    const m=path.match(new RegExp(pattern));
    if(m){match=m;route=candidate;break;}
  }
  if(!route)return error("not_found",404);
  let parsed;
  try {parsed=parseQuery(url,route);} catch(e){return error(e.message==="invalid_fields"?"invalid_fields":"invalid_query",400);}
  if(match[1]) {
    if(!isId(match[1]))return error(route.path.includes("{project_id}")?"invalid_project_id":route.path.includes("{issue_id}")?"invalid_issue_id":"invalid_resource_id",400);
    parsed.args[route.path.includes("{project_id}")?"project_id":route.path.includes("{resource_id}")?"resource_id":"issue_id"]=match[1];
  }
  try {
    if(parsed.delivery==="reference"){
      if(redeemed)return error("invalid_reference",400);
      const query=new URLSearchParams(url.searchParams);
      query.set("format",parsed.format);query.set("delivery","inline");query.sort();
      const ref=await issueReference(url.pathname,query.toString(),parsed.format,env);
      return response({source:"multica-cloud",view:parsed.view,delivery:"reference",summary:{operation:route.snapshot?"project_snapshot":route.operation,requested:parsed.args,observation:"NOT_FETCHED"},resource:{url:ref.path,format:parsed.format,expires_at:ref.expires_at,expires_in:TTL_SECONDS,semantics:"live_query_on_read",authentication:"bearer_required"}});
    }
    const result=await execute(route.operation,parsed.args,env,fetcher);
    const data=parsed.view==="full"?result.data:compact(result.data,route,parsed.fields,parsed.fieldsExplicit);
    const body={...result,view:parsed.view,data};
    const serialized=serialize(body,parsed.format,parsed.fields);
    if(byteLength(serialized)>MAX_BYTES)return error("response_too_large",502);
    if(parsed.format==="json")return response(body);
    return new Response(serialized,{headers:{"Content-Type":contentTypes[parsed.format],"Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Content-Security-Policy":"default-src 'none'","Referrer-Policy":"no-referrer"}});

  } catch(e) {
    const msg=e?.message??"";
    if(msg==="Issue outside allowed project or unsupported shape"||msg==="Unexpected issue project or response shape; refusing data"||msg==="Unexpected project record or response shape; refusing data")return error("scope_or_shape_denied",403);
    if(msg==="Multica API HTTP 429")return response({error:"upstream_rate_limited",upstream_status:429},503);
    if(msg==="Project outside configured scope")return error("scope_denied",403);
    if(msg==="response_too_large")return error("response_too_large",502);
    if(msg==="invalid_reference")return error("invalid_reference",400);
    if(msg==="unsupported_compact_shape")return error("unsupported_compact_shape",502);
    return response(upstreamError(e),502);
  }
}
