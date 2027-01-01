// Super-admin control for welcome + seasonal greeting email.
// Actions: preview | dry_run | pause | resume | stats | test_to_self
// Sending still requires EMAIL_DELIVERY_ENABLED=true in the worker and,
// for campaigns, seasonal_email_controls.enabled=true. No bulk send here:
// "queue" enqueues capped jobs only after explicit confirm:true.
const {createClient}=require("@supabase/supabase-js");
const {requireRole}=require("./_lib/auth-role.js");
const {welcomeEmail,newYearEmail}=require("./_lib/email-templates.js");
const reply=(code,body)=>({statusCode:code,headers:{"content-type":"application/json","cache-control":"no-store"},body:JSON.stringify(body)});
exports.handler=async event=>{
  if(event.httpMethod!=="POST")return reply(405,{error:"Method not allowed"});
  if((event.body||"").length>2000)return reply(413,{error:"Request too large"});
  let p; try{p=JSON.parse(event.body||"{}");}catch{return reply(400,{error:"Invalid JSON"});}
  const url=process.env.SUPABASE_URL,key=process.env.SUPABASE_SERVICE_ROLE_KEY;
  if(!url||!key)return reply(503,{error:"Email campaign unavailable"});
  const token=(event.headers?.authorization||event.headers?.Authorization||"").replace(/^Bearer\s+/i,"");
  if(!token)return reply(401,{error:"Sign-in required"});
  const db=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
  const auth=await requireRole(db,token,["super"],"Super admin access required");
  if(auth.error)return reply(403,{error:"Access denied"});
  const action=String(p.action||"");
  if(action==="preview"){
    const which=p.template==="welcome"?"welcome":"new_year";
    const mail=which==="welcome"
      ? welcomeEmail({name:p.name||"Timzee"})
      : newYearEmail({name:p.name||"Timzee",year:Number(p.year)||2027});
    return reply(200,{template:which,subject:mail.subject,html:mail.html,text:mail.text,sent:false});
  }
  if(action==="stats"){
    const {data,error}=await db.rpc("seasonal_email_stats");
    if(error)return reply(503,{error:"Stats unavailable (migration applied?)"});
    return reply(200,{stats:data,delivery_enabled:process.env.EMAIL_DELIVERY_ENABLED==="true"});
  }
  if(action==="dry_run"||action==="queue"){
    if(action==="queue"&&p.confirm!==true)
      return reply(400,{error:"Queue requires confirm:true after reviewing dry-run count"});
    const {data,error}=await db.rpc("prepare_new_year_greetings",{
      p_year:Number(p.year)||2027,p_dry_run:action==="dry_run",
      p_limit:Math.min(250,Math.max(1,Number(p.limit)||50))});
    if(error)return reply(503,{error:"Campaign preparer unavailable (migration applied?)"});
    return reply(200,{result:data,sent:false,
      note:"Jobs send only via worker when EMAIL_DELIVERY_ENABLED=true"});
  }
  if(action==="pause"||action==="resume"){
    const {error}=await db.rpc("set_seasonal_email_enabled",{p_enabled:action==="resume"});
    if(error)return reply(503,{error:"Pause switch unavailable (migration applied?)"});
    return reply(200,{enabled:action==="resume"});
  }
  if(action==="test_to_self"){
    const email=String(auth.user?.email||"").toLowerCase();
    if(!email)return reply(400,{error:"Admin account has no email"});
    const template=p.template==="welcome"?"welcome":"new_year_greeting";
    const {error}=await db.rpc("queue_test_email",{
      p_template:template,p_email:email,p_user_id:auth.user.id,p_year:Number(p.year)||2027});
    if(error)return reply(503,{error:"Could not queue test (migration applied?)"});
    return reply(200,{queued:true,to:"admin account email",sent:false,
      note:"Worker sends only when EMAIL_DELIVERY_ENABLED=true"});
  }
  return reply(400,{error:"Unknown action"});
};
