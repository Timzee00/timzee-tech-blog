const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");
const root=path.resolve(__dirname,"..");
const read=name=>fs.readFileSync(path.join(root,name),"utf8");
const REPORT="11111111-1111-4111-8111-111111111111";
const REQUEST="22222222-2222-4222-8222-222222222222";
const ACTOR="33333333-3333-4333-8333-333333333333";
const source=read("netlify/functions/space-report-review.js");
function load({role="admin",dbResult={data:{ok:true,replayed:false,auditId:91},error:null},rpcError=null}={}){
 const calls=[];
 const db={rpc:async(name,args)=>{calls.push({name,args});return rpcError?{data:null,error:rpcError}:dbResult;}};
 const module={exports:{}};
 const requireStub=id=>{
  if(id==="@supabase/supabase-js")return{createClient:()=>db};
  if(id==="./_lib/auth-role.js")return{requireRole:async(_db,_token,roles)=>roles.includes(role)
   ?{role,user:{id:ACTOR}}:{error:role==="user"?"Administrator access required.":"Invalid auth token."}};
  if(id==="./_lib/request.js")return require(path.join(root,"netlify/functions/_lib/request.js"));
  throw Error("Unexpected dependency: "+id);
 };
 vm.runInNewContext("(function(require,module,exports){"+source+"\n})",{console,process},{timeout:1000})(requireStub,module,module.exports);
 return{handler:module.exports.handler,calls};
}
const request=body=>({httpMethod:"POST",headers:{authorization:"Bearer valid-token"},body:JSON.stringify(body)});
const valid={reportId:REPORT,resolution:"resolved",reason:"Reviewed the room context and found a clear policy breach.",requestId:REQUEST};
const withEnv=async fn=>{
 const oldUrl=process.env.SUPABASE_URL,oldKey=process.env.SUPABASE_SERVICE_ROLE_KEY;
 process.env.SUPABASE_URL="https://example.supabase.co";process.env.SUPABASE_SERVICE_ROLE_KEY="test-only";
 try{return await fn();}finally{
  if(oldUrl===undefined)delete process.env.SUPABASE_URL;else process.env.SUPABASE_URL=oldUrl;
  if(oldKey===undefined)delete process.env.SUPABASE_SERVICE_ROLE_KEY;else process.env.SUPABASE_SERVICE_ROLE_KEY=oldKey;
 }
};
test("Live Space report review is POST-only, authenticated and admin-gated",async()=>{
 const {handler,calls}=load();
 assert.equal((await handler({httpMethod:"GET",headers:{}})).statusCode,405);
 assert.equal((await handler({httpMethod:"POST",headers:{}})).statusCode,401);
 await withEnv(async()=>assert.equal((await load({role:"user"}).handler(request(valid))).statusCode,403));
 assert.equal(calls.length,0);
});
test("Live Space review validates its decision and audit note before writing",async()=>{
 const {handler,calls}=load();
 await withEnv(async()=>{
  assert.equal((await handler(request({...valid,resolution:"ban"}))).statusCode,400);
  assert.equal((await handler(request({...valid,reason:"too short"}))).statusCode,400);
  assert.equal((await handler(request({...valid,reportId:"invalid"}))).statusCode,400);
 });
 assert.equal(calls.length,0);
});
test("Live Space report decisions go through the atomic server-only audit RPC",async()=>{
 const {handler,calls}=load();
 await withEnv(async()=>{
  const response=await handler(request(valid));
  const payload=JSON.parse(response.body);
  assert.equal(response.statusCode,200);
  assert.equal(payload.auditRecorded,true);
  assert.equal(payload.auditId,91);
 });
 assert.equal(calls.length,1);
 assert.equal(calls[0].name,"staff_review_space_report");
 assert.deepEqual(JSON.parse(JSON.stringify(calls[0].args)),{p_actor:ACTOR,p_report:REPORT,p_resolution:"resolved",p_reason:valid.reason,p_request:REQUEST});
});
test("duplicate and forbidden reviews fail closed without claiming success",async()=>{
 await withEnv(async()=>{
  assert.equal((await load({rpcError:{code:"23505"}}).handler(request(valid))).statusCode,409);
  assert.equal((await load({rpcError:{code:"42501"}}).handler(request(valid))).statusCode,403);
 });
});
test("the database migration enforces atomic service-role-only audit and active founder role",()=>{
 const sql=read("supabase/migrations/20261129232000_spaces_report_staff_review_rpc.sql");
 assert.match(sql,/current_setting\('role',true\) IS DISTINCT FROM 'service_role'/);
 assert.match(sql,/account_status='active'/);
 assert.match(sql,/v_role NOT IN \('admin','super'\)/);
 assert.match(sql,/FOR UPDATE/);
 assert.match(sql,/review_status=p_resolution/);
 assert.match(sql,/INSERT INTO public\.moderation_audit/);
 assert.match(sql,/request_id/);
 assert.match(sql,/GRANT EXECUTE ON FUNCTION public\.staff_review_space_report[\s\S]*TO service_role/);
});
test("Operations Brain links to its real queue and exposes Live Space reports",()=>{
 const inbox=read("netlify/functions/operations-inbox.js");
 const client=read("assets/js/operations-triage.mjs");
 const consoleClient=read("assets/js/operations-console.mjs");
 const html=read("admin/dashboard.html");
 const liveSpaces=read("assets/js/live-spaces.mjs");
 assert.match(inbox,/spaces:\{table:"spaces_reports",statusColumn:"review_status",status:"pending"/);
 assert.match(client,/space-report-review/);
 assert.match(client,/spaces:"Live Space reports"/);
 assert.match(client,/spaceReviewNote\.length<20/);
 assert.ok(html.includes('<option value="spaces">Live Space reports</option>'));
 assert.ok(consoleClient.includes("dashboard.html?tab=operations&queue=spaces"));
 assert.ok(!consoleClient.includes("admin/spaces-reports.html"));
 assert.ok(liveSpaces.includes("earlier report is already in the review queue"));
 assert.match(liveSpaces,/finally\s*\{\s*if\s*\(submit\)\s*submit\.disabled\s*=\s*false\s*;?\s*\}/);
});
