"use strict";
const {createClient}=require("@supabase/supabase-js");
const {requireRole}=require("./_lib/auth-role.js");
const {parseJsonObject}=require("./_lib/request.js");
const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const json=(statusCode,body)=>({statusCode,headers:{"Content-Type":"application/json","Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"},body:JSON.stringify(body)});
exports.handler=async event=>{
 if(event.httpMethod!=="POST")return json(405,{error:"POST required."});
 const header=event.headers?.authorization||event.headers?.Authorization||"";
 const token=/^Bearer\s+\S+$/i.test(header)?header.replace(/^Bearer\s+/i,"").trim():"";
 if(!token)return json(401,{error:"Sign in as an administrator."});
 const parsed=parseJsonObject(event,4096);
 if(parsed.error)return json(parsed.statusCode,{error:parsed.error});
 const body=parsed.payload;
 const reportId=String(body.reportId||""),resolution=String(body.resolution||"");
 const reason=String(body.reason||"").trim(),requestId=String(body.requestId||"");
 if(!uuid.test(reportId)||!uuid.test(requestId)||!["resolved","dismissed"].includes(resolution)||reason.length<20||reason.length>2000)
  return json(400,{error:"Choose a report, a review decision and a reason of 20–2,000 characters."});
 const url=process.env.SUPABASE_URL;
 const key=process.env.SUPABASE_SERVICE_ROLE_KEY||process.env.SERVICE_ROLE_KEY;
 if(!url||!key)return json(503,{error:"Space report review is not configured."});
 try{
  const db=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
  const guard=await requireRole(db,token,["admin","super"],"Administrator access required.");
  if(guard.error)return json(/token/i.test(guard.error)?401:403,{error:guard.error});
  const {data,error}=await db.rpc("staff_review_space_report",{p_actor:guard.user.id,p_report:reportId,p_resolution:resolution,p_reason:reason,p_request:requestId});
  if(error){
   if(error.code==="42501")return json(403,{error:"Active administrator access required."});
   if(error.code==="23505")return json(409,{error:"This Space report has already been reviewed or the request was reused."});
   if(error.code==="P0002")return json(404,{error:"Space report not found."});
   if(error.code==="22023")return json(400,{error:"The review details are invalid."});
   console.error("Space report review RPC failed",String(error.code||"DB_ERROR"));
   return json(503,{error:"The Space report review could not be recorded."});
  }
  if(data?.ok!==true||!Number.isInteger(Number(data.auditId)))return json(503,{error:"The review could not be verified in the moderation audit."});
  return json(200,{ok:true,auditRecorded:true,auditId:data.auditId,replayed:data.replayed===true});
 }catch(error){
  console.error("Space report review unavailable",error?.message||"unknown");
  return json(503,{error:"Space report review is temporarily unavailable."});
 }
};
