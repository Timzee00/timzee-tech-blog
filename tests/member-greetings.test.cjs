const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const root=path.resolve(__dirname,"..");
const read=file=>fs.readFileSync(path.join(root,file),"utf8");
const migration="supabase/migrations/20261206100500_member_greetings_and_private_birthdays.sql";
const userId="11111111-1111-4111-8111-111111111111";
const jobId="2b984c39-3056-47c8-bbc1-58b9012efaf1";
const oldSecret=process.env.EMAIL_UNSUBSCRIBE_SECRET;
process.env.EMAIL_UNSUBSCRIBE_SECRET="test-only-member-greetings-secret-9e4bbaf34d1c4b8b";
const {
  createGreetingOptOutToken,
  verifyGreetingOptOutToken
}=require("../netlify/functions/_lib/email-opt-out-token.js");
const {loadHandler}=require("./helpers.cjs");

test("member greeting choices default off and birthday storage contains only month and day",()=>{
 const sql=read(migration);
 assert.match(sql,/seasonal_greetings boolean not null default false/i);
 assert.match(sql,/birthday_greetings boolean not null default false/i);
 assert.match(sql,/create table if not exists private\.member_birthdays/i);
 assert.match(sql,/birth_month smallint not null/i);
 assert.match(sql,/birth_day smallint not null/i);
 assert.doesNotMatch(sql,/birth_year|date_of_birth|date\s+of\s+birth/i);
 assert.match(sql,/enable row level security/i);
 assert.match(sql,/revoke all on private\.member_birthdays from public,anon,authenticated/i);
 assert.match(sql,/grant select,insert,update,delete on private\.member_birthdays to service_role/i);
});

test("members can read and change only their own birthday after opting into birthday wishes",()=>{
 const sql=read(migration);
 assert.match(sql,/public\.get_my_birthday\(\)/i);
 assert.match(sql,/where b\.user_id=\(select auth\.uid\(\)\)/i);
 assert.match(sql,/public\.set_my_birthday\(p_month smallint,p_day smallint\)/i);
 assert.match(sql,/v_actor uuid:=\(select auth\.uid\(\)\)/i);
 assert.match(sql,/where p\.user_id=uid and p\.birthday_greetings=true/i);
 assert.match(sql,/if p_month is null and p_day is null then[\s\S]*?delete from private\.member_birthdays where user_id=uid/i);
 assert.match(sql,/grant execute on function public\.get_my_birthday\(\) to authenticated/i);
 assert.match(sql,/grant execute on function public\.set_my_birthday\(smallint,smallint\) to authenticated/i);
});

test("seasonal campaigns queue only active confirmed recipients with explicit seasonal consent",()=>{
 const sql=read(migration);
 const start=sql.indexOf("create or replace function public.queue_seasonal_greeting_campaign");
 const end=sql.indexOf("create or replace function public.prepare_birthday_greetings",start);
 const body=sql.slice(start,end);
 assert.match(body,/security definer/i);
 assert.match(body,/current_setting\('request\.jwt\.claim\.role',true\) is distinct from 'service_role'/i);
 assert.match(body,/pref\.seasonal_greetings is true/i);
 assert.match(body,/u\.email_confirmed_at is not null/i);
 assert.match(body,/coalesce\(p\.account_status,'active'\)='active'/i);
 assert.match(body,/private\.email_suppressions/i);
 assert.match(body,/on conflict\(event_key\) do nothing/i);
 assert.match(body,/seasonal_enabled is distinct from true/i);
  assert.match(body,/pg_advisory_xact_lock/);
  assert.match(body,/created_at>now\(\)-interval '24 hours'/);
});

test("birthday scheduler is idempotent, gated and checks confirmed active opt-in accounts",()=>{
 const sql=read(migration);
 const start=sql.indexOf("create or replace function public.prepare_birthday_greetings");
 const end=sql.indexOf("create or replace function public.can_send_member_greeting",start);
 const body=sql.slice(start,end);
 assert.match(body,/p_dry_run boolean default true/i);
 assert.match(body,/birthday_enabled/i);
 assert.match(body,/pref\.birthday_greetings is true/i);
 assert.match(body,/u\.email_confirmed_at is not null/i);
 assert.match(body,/u\.deleted_at is null/i);
 assert.match(body,/coalesce\(p\.account_status,'active'\)='active'/i);
 assert.match(body,/birthday-greeting:'\|\|b\.user_id::text/i);
 assert.match(body,/on conflict\(event_key\) do nothing/i);
 assert.match(body,/p_dry_run/i);
 assert.match(body,/limit least\(greatest\(coalesce\(p_limit,10\),1\),1000\)/i);
});

test("send-time authorization rechecks current consent, suppression, active account and birthday grace window",()=>{
 const sql=read(migration);
 const start=sql.indexOf("create or replace function public.can_send_member_greeting");
 const end=sql.indexOf("create or replace function public.cache_birthday_greeting_message",start);
 const body=sql.slice(start,end);
 assert.match(body,/security definer/i);
 assert.match(body,/current_setting\('request\.jwt\.claim\.role',true\) is distinct from 'service_role'/i);
 assert.match(body,/p_birthday_date<today_utc-7/i);
 assert.match(body,/pref\.birthday_greetings=true/i);
 assert.match(body,/pref\.seasonal_greetings=true/i);
  assert.match(body,/campaign\.created_at>=now\(\)-interval '30 days'/i);
 assert.match(body,/private\.email_suppressions/i);
 assert.match(body,/coalesce\(p\.account_status,'active'\)='active'/i);
});

test("turning a greeting category off cancels queued jobs and birthday opt-out removes the date",()=>{
 const sql=read(migration);
 assert.match(sql,/old\.birthday_greetings is true and new\.birthday_greetings is false/i);
 assert.match(sql,/delete from private\.member_birthdays where user_id=new\.user_id/i);
 assert.match(sql,/old\.seasonal_greetings is true and new\.seasonal_greetings is false/i);
 assert.match(sql,/j\.template='birthday_greeting'/i);
 assert.match(sql,/j\.template='seasonal_greeting'/i);
 assert.match(sql,/private\.email_jobs/i);
});

test("member settings expose independent greeting choices and private birthday controls",()=>{
 const js=read("assets/js/settings-page.js");
 assert.match(js,/data-email-notification="seasonal_greetings"/);
 assert.match(js,/data-email-notification="birthday_greetings"/);
 assert.match(js,/id="birthdayMonth"/);
 assert.match(js,/id="birthdayDay"/);
 assert.match(js,/get_my_birthday/);
 assert.match(js,/set_my_birthday/);
 assert.match(js,/not your birth year/i); // month/day-only storage is deliberate.
 assert.doesNotMatch(js,/birth_year|date_of_birth/i);
 assert.match(js,/Turn on Birthday wishes from Blip/);
});

test("birthday email automation has independent environment gates and no approval queue",()=>{
 const scheduler=read("netlify/functions/email-birthday-preparer.js");
 assert.match(scheduler,/EMAIL_DELIVERY_ENABLED!=="true"/);
 assert.match(scheduler,/EMAIL_BIRTHDAY_ENABLED!=="true"/);
 assert.match(scheduler,/EMAIL_BIRTHDAY_AI_ENABLED!=="true"/);
 assert.match(scheduler,/GROQ_API_KEY/);
 assert.match(scheduler,/p_dry_run:false/);
 const worker=read("netlify/functions/email-worker.js");
 assert.match(worker,/generateBirthdayMessage/);
 assert.match(worker,/cache_birthday_greeting_message/);
  assert.ok((worker.match(/can_send_member_greeting/g)||[]).length>=2,"greeting permission must be checked before and after Blip generation");
 assert.match(worker,/Do not pretend to be a human/i);
 assert.match(worker,/Do not mention offers, discounts, products, promotions/i);
 assert.match(worker,/createGreetingOptOutToken/);
});

test("signed greeting opt-out token cannot be altered and is category-specific",()=>{
 const birthday={id:jobId,template:"birthday_greeting",payload:{user_id:userId}};
 const token=createGreetingOptOutToken(birthday);
 assert.deepEqual(verifyGreetingOptOutToken(token),{
  jobId,userId,category:"birthday_greetings"
 });
  const changed=(token[0]==="A"?"B":"A")+token.slice(1);
  assert.equal(verifyGreetingOptOutToken(changed),null);
 assert.equal(verifyGreetingOptOutToken("invalid"),null);
 assert.throws(()=>createGreetingOptOutToken({
  id:jobId,template:"message_digest",payload:{user_id:userId}
 }),/stable identifiers or category/);
});

test("birthday preparer stays paused unless all server-side delivery, AI and signing gates are present",async()=>{
 let calls=0;
 const handler=loadHandler("email-birthday-preparer",{rpc:async()=>{calls++;throw Error("Should stay paused");}});
 const response=await handler();
 assert.equal(response.statusCode,200);
 assert.match(response.body,/paused/i);
 assert.equal(calls,0);
});

test("birthday preparer queues only a bounded page after every server gate is enabled",async()=>{
 let called;
 const handler=loadHandler("email-birthday-preparer",{rpc:async(name,args)=>{
  called={name,args};return {data:{enabled:true,eligible:3,enqueued:3},error:null};
 }},{env:{
  EMAIL_DELIVERY_ENABLED:"true",EMAIL_BIRTHDAY_ENABLED:"true",
  EMAIL_BIRTHDAY_AI_ENABLED:"true",GROQ_API_KEY:"test-groq",
  EMAIL_UNSUBSCRIBE_SECRET:"a-test-unsubscribe-secret-with-32-chars"
 }});
 const response=await handler();
 assert.equal(response.statusCode,200);
 assert.equal(called.name,"prepare_birthday_greetings");
 assert.deepEqual(JSON.parse(JSON.stringify(called.args)),{p_dry_run:false,p_limit:1000});
 assert.equal(JSON.parse(response.body).enqueued,3);
});

test("a birthday opt-out during Blip generation suppresses the job before Brevo",async()=>{
 const job={
  id:jobId,template:"birthday_greeting",recipient_email:"member@example.test",
  payload:{user_id:userId,name:"Test Member",birthday_date:"2026-12-06"}
 };
 const permissionCalls=[];
 const providerCalls=[];
 const rpcCalls=[];
 const handler=loadHandler("email-worker",{rpc:async(name,args)=>{
  rpcCalls.push({name,args});
  if(name==="email_delivery_statistics")return {data:{sent_last_24h:0},error:null};
  if(name==="activate_identity_email_dispatch")return {data:true,error:null};
  if(name==="claim_email_jobs")return {data:[job],error:null};
  if(name==="is_email_suppressed")return {data:false,error:null};
  if(name==="can_send_member_greeting"){
    permissionCalls.push(args);
    return {data:permissionCalls.length===1,error:null};
  }
  if(name==="cache_birthday_greeting_message")return {data:true,error:null};
  if(name==="suppress_email_job")return {data:true,error:null};
  throw Error("Unexpected RPC "+name);
 }},{env:{
  EMAIL_DELIVERY_ENABLED:"true",EMAIL_BIRTHDAY_ENABLED:"true",EMAIL_BIRTHDAY_AI_ENABLED:"true",
  GROQ_API_KEY:"test-groq",BREVO_API_KEY:"test-brevo",
  BREVO_SENDER_EMAIL:"sender@example.test",
  EMAIL_UNSUBSCRIBE_SECRET:"a-test-unsubscribe-secret-with-32-chars"
 },fetch:async(url)=>{
  if(url==="https://api.groq.com/openai/v1/chat/completions"){
    providerCalls.push("groq");
    return {ok:true,status:200,json:async()=>({choices:[{message:{content:"Happy birthday! May your day be filled with joy and good things."}}]})};
  }
  providerCalls.push("brevo");
  throw Error("Brevo must not receive a greeting after the opt-out");
 }});
 const response=await handler();
 assert.equal(permissionCalls.length,2,"one consent check before writing and one immediately before sending");
 assert.deepEqual(providerCalls,["groq"]);
 assert.equal(rpcCalls.filter(call=>call.name==="suppress_email_job").length,1);
 assert.equal(rpcCalls.filter(call=>call.name==="complete_email_job").length,0);
 assert.equal(JSON.parse(response.body).sent,0);
 assert.equal(JSON.parse(response.body).suppressed,1);
});

test("signed greeting unsubscribe changes only the signed category",async()=>{
 const calls=[];
 const handler=loadHandler("email-opt-out",{rpc:async(name,args)=>{
  calls.push({name,args});return {data:true,error:null};
 }});
 const token=createGreetingOptOutToken({
  id:jobId,template:"seasonal_greeting",payload:{user_id:userId}
 });
 const response=await handler({httpMethod:"POST",body:JSON.stringify({token}),headers:{}});
 assert.equal(response.statusCode,200);
 assert.match(JSON.parse(response.body).message,/Seasonal greetings/);
 assert.equal(calls.length,1);
 assert.equal(calls[0].name,"opt_out_member_greeting_email");
 assert.equal(calls[0].args.p_user_id,userId);
 assert.equal(calls[0].args.p_category,"seasonal_greetings");
});

test("invalid greeting unsubscribe never contacts the database",async()=>{
 let called=false;
 const handler=loadHandler("email-opt-out",{rpc:async()=>{called=true;return {data:true,error:null};}});
 const response=await handler({httpMethod:"POST",body:'{"token":"tampered"}',headers:{}});
 assert.equal(response.statusCode,400);
 assert.equal(called,false);
});

test("greeting dashboard previews opt-in audience and requires explicit confirmation before queueing",()=>{
 const html=read("super/member-greetings.html");
 for(const id of ["seasonalCount","birthdayCount","seasonalDelivery","birthdayDelivery",
   "seasonalSubject","seasonalMessage","previewAudience","queueCampaign","campaignStatus"])
   assert.ok(html.includes('id="'+id+'"'),"missing "+id);
 assert.match(html,/Queue greeting campaign/);
 assert.match(html,/window\.confirm/);
 assert.match(html,/Only members who explicitly enabled seasonal greetings/i);
 assert.match(html,/greetingStatus=1/);
});

test("admin navigation is grouped by task while preserving every existing workflow",()=>{
 const admin=read("admin/dashboard.html");
 const superPanel=read("super/professional-panel.html");
 const client=read("assets/js/admin.js");
 const css=read("assets/css/admin.css");
 for(const name of ["Content","People &amp; safety","Platform tools","Appearance &amp; revenue","Admin account"])
  assert.ok(admin.includes("<summary>"+name+"</summary>"),"admin group missing "+name);
 for(const name of ["Team &amp; access","Content &amp; intelligence","Communications","Platform settings","Danger zone"])
  assert.ok(superPanel.includes("<summary>"+name+"</summary>"),"super-admin group missing "+name);
 assert.match(superPanel,/member-greetings\.html/);
 assert.match(client,/selectedGroup=button\.closest\("\.admin-nav-group"\)/);
 assert.match(superPanel,/selectedGroup=btn\.closest\("\.admin-nav-group"\)/);
 assert.match(css,/\.admin-nav-group/);
});

test("super-admin greeting operations remain restricted and expose only counts, not member addresses",()=>{
 const api=read("netlify/functions/email-operations.js");
 assert.match(api,/requireRole\(db,token,\["super"\]/);
 assert.match(api,/queue_seasonal_greeting_campaign/);
 assert.match(api,/preview_seasonal_greeting_recipients/);
 assert.match(api,/member_greeting_delivery_status/);
 assert.match(api,/worker_daily_cap/);
 assert.match(api,/email_sent:false/);
});

test.after(()=>{
 if(oldSecret===undefined)delete process.env.EMAIL_UNSUBSCRIBE_SECRET;
 else process.env.EMAIL_UNSUBSCRIBE_SECRET=oldSecret;
});
