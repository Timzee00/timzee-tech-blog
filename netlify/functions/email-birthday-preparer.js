const {createClient}=require("@supabase/supabase-js");

exports.handler=async()=>{
  // Two feature switches plus the global delivery switch keep birthday AI
  // generation disabled until both provider and delivery paths are verified.
  if(process.env.EMAIL_DELIVERY_ENABLED!=="true" ||
     process.env.EMAIL_BIRTHDAY_ENABLED!=="true" ||
     process.env.EMAIL_BIRTHDAY_AI_ENABLED!=="true" ||
     !process.env.GROQ_API_KEY ||
     String(process.env.EMAIL_UNSUBSCRIBE_SECRET||"").length<32){
    return {statusCode:200,body:"Birthday greeting preparation paused"};
  }
  const url=process.env.SUPABASE_URL,key=process.env.SUPABASE_SERVICE_ROLE_KEY;
  if(!url||!key)return {statusCode:503,body:"Birthday greeting database configuration unavailable"};
  const db=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
  const {data,error}=await db.rpc("prepare_birthday_greetings",{
    p_dry_run:false,p_limit:1000
  });
  if(error){
    console.error("Birthday greeting preparation failed",error.code||"DB_ERROR");
    return {statusCode:503,body:"Birthday greeting preparation unavailable"};
  }
  const result={
    enabled:data?.enabled===true,
    eligible:Number(data?.eligible||0),
    enqueued:Number(data?.enqueued||0)
  };
  console.log("Birthday greeting preparation",result);
  return {statusCode:200,body:JSON.stringify(result)};
};
exports.config={schedule:"15 8 * * *"};
