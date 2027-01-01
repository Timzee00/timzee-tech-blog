import {syncObservedRegion} from "./observed-region.mjs";
import {supabase,getCurrentUser} from "./supabase.js";
import {verifiedAvatar,verifiedName} from "./verified-identity.mjs";
const $=id=>document.getElementById(id);
const SPACE_PRESENCE_KEY="timzee:space-window-v1";
const SPACE_COMMAND_KEY="timzee:space-command-v1";
let handoffRequested=false;
let handoffTimer=null;
let lastRemoteCommand="";
const POPUP_OWNER=typeof crypto!=="undefined"&&crypto.randomUUID?crypto.randomUUID():"";
let presenceInterval=null;
function publishSpacePresence(){
 if(q.get("mini")!=="1"||!state.joined||!state.livekit||!state.roomId)return;
 try{localStorage.setItem(SPACE_PRESENCE_KEY,JSON.stringify({
   roomId:state.roomId,title:String(state.room?.title||"Live Space").slice(0,100),
   owner:POPUP_OWNER,seen:Date.now(),role:state.role,
   micOn:state.livekit.localParticipant?.isMicrophoneEnabled===true,connected:true,coverUrl:String(state.room?.cover_url||"").startsWith("http")?state.room.cover_url:""
 }))}catch{}
}
function clearSpacePresence(){
 if(presenceInterval){clearInterval(presenceInterval);presenceInterval=null}
 if(q.get("mini")!=="1")return;
 try{
   const current=JSON.parse(localStorage.getItem(SPACE_PRESENCE_KEY)||"null");
   if(current?.owner===POPUP_OWNER)localStorage.removeItem(SPACE_PRESENCE_KEY);
 }catch{}
}

const UUID=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const tabs=["live","upcoming","mine","here"];
const q=new URLSearchParams(location.search);
if(q.get("mini")==="1")document.body.classList.add("space-popout-mode");
const state={user:null,rooms:[],room:null,roomId:null,tab:"live",participants:[],profiles:new Map(),joined:false,role:"listener",livekit:null,heartbeat:null,poll:null,lastReactionAt:0,busy:false,mutedUsers:new Set(),desiredMic:false,audioConfigured:false,capabilityChecked:false,roomsRequestId:0,joining:false,micPermissionError:"",refreshingSpeaking:false,lastSpeakerUpgradeAt:0,micPreparedAt:0,activeSpeakerIds:new Set(),speakingStatusHint:"",speakerRequestLoadId:0,pinnedSpeakerId:null,coverSceneId:null,coverFile:null,coverObjectUrl:"",sessionCovers:new Map(),chatMessages:[],chatAvailable:null,chatLoading:false,lastChatSentAt:0,lastChatBody:""};
const el=(tag,text="",className="")=>{const item=document.createElement(tag);item.textContent=String(text);if(className)item.className=className;return item};
const alertStatus=(message,tone="neutral")=>{const s=$("spacesStatus");s.textContent=message;s.dataset.tone=tone};
const audioStatus=message=>$("spaceAudioStatus").textContent=message;
function success(response){if(response.error)throw response.error;return response.data}
function validId(value){return UUID.test(String(value||""))}
function authRequired(){if(state.user)return true;alertStatus("Sign in to host or join live audio.","error");return false}
const button=(text,onclick)=>{const b=el("button",text,"btn ghost sm");b.type="button";b.addEventListener("click",onclick);return b};
const dateLabel=value=>{const date=new Date(value);return Number.isFinite(date.getTime())?date.toLocaleString():"Unscheduled"};
const roomExpired=room=>room?.status==="live"&&Number.isFinite(Date.parse(room.starts_at))&&
 Date.now()>=Date.parse(room.starts_at)+Math.max(1,Number(room.max_duration_minutes)||30)*60000;
// Cover / gifts / chat columns may not exist on the live database yet. Every
// read and insert that mentions them falls back to the original column set
// instead of failing, so the page keeps working before the migration lands.
const ROOM_BASE_COLUMNS="id,owner_id,workspace_id,post_id,community_id,title,description,visibility,status,starts_at,capacity,max_duration_minutes,allow_requests,speaking_mode";
const ROOM_COLUMN_SETS=[
 ROOM_BASE_COLUMNS+",cover_url,cover_emoji,gifts_enabled,chat_enabled,pinned_speaker_id",
 ROOM_BASE_COLUMNS+",cover_url,cover_emoji,gifts_enabled,chat_enabled",
 ROOM_BASE_COLUMNS
];
function isMissingSchemaError(error){
 const code=String(error?.code||""),message=String(error?.message||error||"");
 return ["42703","42P01","PGRST200","PGRST202","PGRST204","PGRST205"].includes(code)||
  /column|schema cache|does not exist|could not find/i.test(message);
}
// makeQuery(columns) must return a fresh query promise for each attempt.
async function queryRoomsWithFallback(makeQuery){
 let result=null;
 for(const columns of ROOM_COLUMN_SETS){
  result=await makeQuery(columns);
  if(!result.error||!isMissingSchemaError(result.error))return result;
 }
 return result;
}
// Built-in covers are pure CSS gradient scenes. A chosen scene is stored in
// cover_url as "scene:<id>" so it survives without any uploaded file.
const COVER_SCENES=[
 {id:"teal-wave",label:"Teal wave",emoji:"🎙",gradient:"radial-gradient(circle at 85% 0%,#1d7a6d 0,transparent 55%),linear-gradient(135deg,#071b29,#146455)"},
 {id:"sunset",label:"Sunset",emoji:"🌇",gradient:"radial-gradient(circle at 80% 15%,#ffd166 0,transparent 45%),linear-gradient(135deg,#3b1d5e,#c73e5a 60%,#f4845f)"},
 {id:"ocean",label:"Ocean",emoji:"🌊",gradient:"radial-gradient(circle at 15% 0%,#7fe7dc 0,transparent 50%),linear-gradient(140deg,#062a4d,#0e6ba8 65%,#19b5a6)"},
 {id:"violet",label:"Violet stage",emoji:"🎧",gradient:"radial-gradient(circle at 50% 0%,#b388ff 0,transparent 55%),linear-gradient(135deg,#160b2e,#4a1d8f 60%,#7b2d8b)"},
 {id:"ember",label:"Ember",emoji:"🔥",gradient:"radial-gradient(circle at 85% 90%,#ffb347 0,transparent 50%),linear-gradient(135deg,#1c0a08,#7a2410 55%,#c75300)"},
 {id:"forest",label:"Forest",emoji:"🌿",gradient:"radial-gradient(circle at 20% 0%,#b7f0ad 0,transparent 45%),linear-gradient(140deg,#07271a,#14532d 60%,#2e7d4f)"},
 {id:"rose",label:"Rose",emoji:"💬",gradient:"radial-gradient(circle at 85% 10%,#ffc2d4 0,transparent 50%),linear-gradient(135deg,#2e0a1e,#8f1d56 60%,#d6336c)"},
 {id:"midnight",label:"Midnight",emoji:"🌙",gradient:"radial-gradient(circle at 80% 0%,#9db4ff 0,transparent 45%),linear-gradient(135deg,#050914,#14224d 60%,#274690)"}
];
const COVER_EMOJIS=["🎙","🎧","🔥","💬","🚀","🎵","⚽","💡","🌍","❤️"];
const coverSceneById=id=>COVER_SCENES.find(scene=>scene.id===id)||null;
function safeCoverUrl(value){
 const url=String(value||"").trim();
 if(/^scene:[a-z0-9-]+$/i.test(url))return url;
 if(/^data:image\/(png|jpe?g|gif|webp);base64,/i.test(url))return url;
 try{
  const parsed=new URL(url);
  return parsed.protocol==="https:"||parsed.protocol==="http:"?parsed.href:"";
 }catch{return ""}
}
// Deterministic fallback scene so every room still gets a picture header.
function defaultCoverScene(room){
 const seed=String(room?.id||room?.title||"space");
 let hash=0;for(let i=0;i<seed.length;i++)hash=(hash*31+seed.charCodeAt(i))>>>0;
 return COVER_SCENES[hash%COVER_SCENES.length];
}
// What to draw for a room: session override (cover chosen this visit, in case
// the database cannot store it yet) wins over the stored columns.
function effectiveCover(room){
 const session=room?.id?state.sessionCovers.get(room.id):null;
 const coverUrl=safeCoverUrl(session?.cover_url??room?.cover_url);
 const scene=coverUrl.startsWith("scene:")?coverSceneById(coverUrl.slice(6)):null;
 const emoji=String(session?.cover_emoji??room?.cover_emoji??"").trim()||scene?.emoji||"";
 return {imageUrl:scene?"":coverUrl,scene:scene||(coverUrl?"":defaultCoverScene(room)),emoji:emoji||"🎙"};
}
function paintCover(node,imgNode,emojiNode,room){
 const cover=effectiveCover(room);
 node.style.background=cover.scene?cover.scene.gradient:"";
 imgNode.hidden=!cover.imageUrl;
 if(cover.imageUrl&&imgNode.getAttribute("src")!==cover.imageUrl)imgNode.src=cover.imageUrl;
 if(!cover.imageUrl)imgNode.removeAttribute("src");
 emojiNode.textContent=cover.emoji;
 emojiNode.hidden=Boolean(cover.imageUrl);
}
// Host RPCs may land under either name; try the plain name, then host_*.
async function rpcWithNameFallback(names,args){
 let result=null;
 for(const name of names){
  result=await supabase.rpc(name,args).catch(error=>({error}));
  if(!result.error||!isMissingSchemaError(result.error))return result;
 }
 return result;
}
function dispatchSpaceContext(){
 window.dispatchEvent(new CustomEvent("blipmood:space-context",{detail:{
  roomId:state.roomId||null,
  hostId:state.room?.owner_id||null,
  giftsEnabled:state.room?.gifts_enabled!==false,
  joined:state.joined===true
 }}));
}
// Use the server's actual start time; interval ticks are only for repainting.
// Wall-clock math corrects itself after tab suspension, reload and reconnect.
function spaceClockAt(room,now=Date.now()){
 const startedAt=Date.parse(room?.starts_at||"");
 if(room?.status!=="live"||!Number.isFinite(startedAt))return null;
 const limitMs=Math.max(1,Number(room.max_duration_minutes)||30)*60000;
 return {
  elapsedSeconds:Math.max(0,Math.floor((now-startedAt)/1000)),
  remainingSeconds:Math.max(0,Math.ceil((startedAt+limitMs-now)/1000)),
  expired:now>=startedAt+limitMs
 };
}
function formatSpaceClock(totalSeconds){
 const seconds=Math.max(0,Math.floor(Number(totalSeconds)||0));
 const hours=Math.floor(seconds/3600),minutes=Math.floor(seconds%3600/60),remainder=seconds%60;
 const two=value=>String(value).padStart(2,"0");
 return hours?hours+":"+two(minutes)+":"+two(remainder):two(Math.floor(seconds/60))+":"+two(remainder);
}
let spaceClockTicker=null,spaceClockExpired=null;
function stopSpaceClock(){
 if(spaceClockTicker!==null){clearInterval(spaceClockTicker);spaceClockTicker=null}
 spaceClockExpired=null;
 $("spaceClock").hidden=true;
}
function updateSpaceClock(){
 const clock=spaceClockAt(state.room),wrapper=$("spaceClock");
 if(!clock){wrapper.hidden=true;spaceClockExpired=null;return}
 wrapper.hidden=false;
 $("spaceElapsed").textContent=formatSpaceClock(clock.elapsedSeconds);
 $("spaceRemaining").textContent=formatSpaceClock(clock.remainingSeconds);
 $("spaceElapsed").setAttribute("datetime","PT"+clock.elapsedSeconds+"S");
 $("spaceRemaining").setAttribute("datetime","PT"+clock.remainingSeconds+"S");
 wrapper.classList.toggle("time-up",clock.expired);
 if(clock.expired!==spaceClockExpired){
  spaceClockExpired=clock.expired;
  $("spaceLiveBadge").textContent=clock.expired?"TIME LIMIT REACHED":"● LIVE";
  if(clock.expired)configureControls();
 }
}
function startSpaceClock(){
 if(spaceClockTicker!==null)clearInterval(spaceClockTicker);
 spaceClockTicker=setInterval(updateSpaceClock,1000);
 updateSpaceClock();
}
// Request microphone permission on the user's Create/Join action. The browser
// always controls the initial prompt; never silently bypass it.
async function prepareMicrophone(){
 if(!navigator.mediaDevices?.getUserMedia){
  state.micPermissionError="Microphone access is not available in this browser. You can still listen.";
  return false;
 }
 try{
  const stream=await navigator.mediaDevices.getUserMedia({
   audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}
  });
  stream.getTracks().forEach(track=>track.stop());
  state.micPermissionError="";
  state.micPreparedAt=Date.now();
  return true;
 }catch(error){
  state.micPermissionError=error?.name==="NotAllowedError"||error?.name==="PermissionDeniedError"
   ?"Mic permission blocked. Allow your browser to use the mic to speak."
   :"Microphone unavailable. Check your device and try again.";
  return false;
 }
}
async function loadAudioCapabilities(){
 try{
  const response=await fetch("/.netlify/functions/spaces-capabilities",{method:"GET",cache:"no-store"});
  const data=await response.json();
  state.audioConfigured=response.ok&&data.audioConfigured===true;
 }catch(error){
  console.warn("Audio provider readiness unavailable:",error);
  state.audioConfigured=false;
 }finally{
  state.capabilityChecked=true;
  const option=$("spacesTiming").querySelector('option[value="now"]');
  if(option)option.disabled=!state.audioConfigured;
  if(!state.audioConfigured&&$("spacesTiming").value==="now"){
   $("spacesTiming").value="later";
   $("spacesDateField").hidden=false;
  }
  updateSpaceForm();
 }
 return state.audioConfigured;
}
async function loadRooms(){
 const requestId=++state.roomsRequestId;
 const tab=state.tab;
 if((tab==="mine"&&!state.user)||(tab==="here"&&
   !["community","post","workspace"].some(key=>validId(q.get(key))))){
  state.rooms=[];renderRooms();return;
 }
 const now=Date.now();
 const makeQuery=columns=>{
  let query=supabase.from("spaces_rooms").select(columns);
  if(tab==="live"){
   // All configured room durations are at most 60 minutes.
   query=query.eq("status","live")
    .gte("starts_at",new Date(now-60*60000).toISOString());
  }else if(tab==="upcoming"){
   query=query.eq("status","scheduled")
    .gte("starts_at",new Date(now-5*60000).toISOString());
  }else if(tab==="mine"){
   query=query.eq("owner_id",state.user.id);
  }else if(tab==="here"){
   const fields=[["community","community_id"],["post","post_id"],["workspace","workspace_id"]];
   const match=fields.find(([key])=>validId(q.get(key)));
   query=query.eq(match[1],q.get(match[0]));
  }
  return query.order("starts_at",{ascending:tab==="upcoming"}).limit(50);
 };
 try{
  const rows=success(await queryRoomsWithFallback(makeQuery))||[];
  if(requestId!==state.roomsRequestId)return; // Discard stale network responses after a tab switch.
  state.rooms=rows;renderRooms();
 }catch(error){
  if(requestId!==state.roomsRequestId)return;
  state.rooms=[];renderRooms();
  alertStatus(error.message||"Space discovery is temporarily unavailable.","error");
 }
}
function visibleRooms(){
 const room=state.rooms;
 if(state.tab==="live")return room.filter(r=>r.status==="live"&&!roomExpired(r));
 if(state.tab==="upcoming")return room.filter(r=>r.status==="scheduled");
 if(state.tab==="mine")return state.user?room.filter(r=>r.owner_id===state.user.id):[];
 const here=[q.get("community"),q.get("post"),q.get("workspace")].find(validId);
 return here?room.filter(r=>[r.workspace_id,r.post_id,r.community_id].includes(here)):[];
}
function renderRooms(){
 const list=$("spacesList");list.replaceChildren();
 const rooms=visibleRooms();
 if(!rooms.length)list.append(el("p",state.tab==="here"?
  "Open a Space from an article, community, or organization to see its linked sessions.":
  "Nothing here yet. Start a meaningful conversation.","studio-muted"));
 for(const r of rooms){
  const article=el("article","","space-item");
  const live=r.status==="live"&&!roomExpired(r);
  const badge=el("span",roomExpired(r)?"TIME ENDED":live?"● LIVE":r.status==="scheduled"?"◷ UPCOMING":"ENDED",
   live?"space-live-badge":"space-live-badge space-upcoming-badge");
  const title=el("h3",r.title),intro=el("p",r.description||"Join the conversation.");
  intro.textContent=intro.textContent.slice(0,120);
  const mode=r.speaking_mode==="open"?"Open mic":"Request to speak";
  const meta=el("p",dateLabel(r.starts_at)+" · "+r.capacity+" seats · "+r.visibility+" · "+mode,"space-item-meta");
  const cover=el("div","","space-cover"),coverImg=el("img","","space-cover-img"),
   coverEmoji=el("span","","space-cover-emoji");
  coverImg.alt="";coverImg.loading="lazy";
  cover.setAttribute("aria-hidden","true");
  paintCover(cover,coverImg,coverEmoji,r);
  badge.classList.add("space-cover-badge");
  cover.append(coverImg,coverEmoji,badge);
  article.append(cover,title,intro,meta);
  const entryButton=button(live?"🎙 Join live":"View Space →",async()=>{
   if(entryButton.disabled)return;
   if(live&&!state.user){
    location.href="login.html?next="+encodeURIComponent("/spaces.html?room="+r.id+"&join=1");
    return;
   }
   entryButton.disabled=true;
   entryButton.textContent=live?"Connecting…":"Opening…";
   alertStatus(live?"Opening this Space and connecting audio…":"Opening Space…");
   try{
    await openRoom(r.id,{joinImmediately:live});
   }catch(error){alertStatus(error?.message||"Could not open this Space. Try again.","error")}
   finally{entryButton.disabled=false;entryButton.textContent=live?"🎙 Join live":"View Space →"}
  });
  article.append(entryButton);
  list.append(article);
 }
}
function setTab(name){
 if(!tabs.includes(name))return;
 state.tab=name;
 document.querySelectorAll("[data-space-tab]").forEach(node=>{
  const selected=node.dataset.spaceTab===name;
  node.classList.toggle("active",selected);node.setAttribute("aria-selected",String(selected));
 });
 void loadRooms();
}
async function loadRelatedChoices(){
 const fields=[
  {id:"spacesPostId",table:"posts",param:"post",filter:q=>q.eq("status","published").order("created_at",{ascending:false})},
  {id:"spacesCommunityId",table:"discussion_topics",param:"community",filter:q=>q.eq("community_state","active").order("title",{ascending:true})}
 ];
 await Promise.all(fields.map(async field=>{
  const select=$(field.id);if(!select)return;
  try{
   const {data,error}=await field.filter(supabase.from(field.table).select("id,title")).limit(100);
   if(error)throw error;
   for(const item of data||[]){
    if(!validId(item.id))continue;
    const option=el("option",String(item.title||"Untitled").slice(0,110));
    option.value=item.id;select.append(option);
   }
   const linked=q.get(field.param);
   if(validId(linked)&&![...select.options].some(opt=>opt.value===linked)){
    const one=await supabase.from(field.table).select("id,title").eq("id",linked).maybeSingle();
    if(!one.error&&one.data){const option=el("option",String(one.data.title||"Linked item").slice(0,110));option.value=linked;select.append(option)}
   }
   if(validId(linked)&&[...select.options].some(opt=>opt.value===linked))select.value=linked;
  }catch(error){console.warn("Related Space choices unavailable:",field.table,error?.message||"unavailable")}
 }));
}
async function loadWorkspaces(){
 if(!state.user)return;
 const result=await supabase.from("team_workspaces").select("id,name,kind").limit(50);
 if(result.error)return;
 const select=$("spacesWorkspace");
 for(const ws of result.data||[]){const option=el("option",ws.name+" · "+ws.kind);option.value=ws.id;select.append(option)}
 const id=q.get("workspace");if(validId(id)&&[...select.options].some(o=>o.value===id))select.value=id;
}
function updateSpaceForm(){
 const immediate=$("spacesTiming").value==="now";
 $("spacesDateField").hidden=immediate;
 $("spacesRequestField").hidden=$("spacesSpeakingMode").value!=="request";
 $("spacesSubmit").textContent=immediate?"Create & go live 🎙":"Schedule Space";
}
function showCreate(show){
 $("spacesCreate").hidden=!show;updateSpaceForm();
 if(show){$("spacesCreate").scrollIntoView({behavior:"smooth",block:"start"});$("spacesCreateForm").elements.title.focus()}
}
const coverNotice=message=>{$("spacesCoverNotice").textContent=message};
// Preview priority mirrors what createRoom will save: file, then link, then scene.
function refreshCoverPreview(){
 const preview=$("spacesCoverPreview"),img=$("spacesCoverPreviewImg"),emoji=$("spacesCoverPreviewEmoji");
 const scene=coverSceneById(state.coverSceneId);
 const typedEmoji=$("spacesCoverEmoji").value.trim();
 const link=safeCoverUrl($("spacesCoverUrl").value.trim());
 const imageUrl=state.coverObjectUrl||(link&&!link.startsWith("scene:")?link:"");
 preview.style.background=!imageUrl&&scene?scene.gradient:
  !imageUrl?defaultCoverScene({title:$("spacesCreateForm").elements.title.value}).gradient:"";
 img.hidden=!imageUrl;
 if(imageUrl&&img.getAttribute("src")!==imageUrl)img.src=imageUrl;
 if(!imageUrl)img.removeAttribute("src");
 emoji.textContent=typedEmoji||scene?.emoji||"🎙";
 emoji.hidden=Boolean(imageUrl);
 document.querySelectorAll("[data-cover-scene]").forEach(node=>{
  const selected=node.dataset.coverScene===state.coverSceneId&&!state.coverFile&&!link;
  node.classList.toggle("selected",selected);
  node.setAttribute("aria-pressed",String(selected));
 });
}
function clearCoverSelection(){
 state.coverSceneId=null;state.coverFile=null;
 if(state.coverObjectUrl)URL.revokeObjectURL(state.coverObjectUrl);
 state.coverObjectUrl="";
 $("spacesCoverFile").value="";$("spacesCoverUrl").value="";$("spacesCoverEmoji").value="";
 refreshCoverPreview();
}
function initCoverEditor(){
 const gallery=$("spacesCoverGallery");
 for(const scene of COVER_SCENES){
  const choice=el("button","","space-cover-choice");
  choice.type="button";choice.dataset.coverScene=scene.id;
  choice.setAttribute("aria-pressed","false");
  choice.setAttribute("aria-label","Use the "+scene.label+" cover");
  choice.style.background=scene.gradient;
  choice.append(el("span",scene.emoji,"space-cover-choice-emoji"),el("small",scene.label));
  choice.addEventListener("click",()=>{
   state.coverSceneId=scene.id;state.coverFile=null;
   if(state.coverObjectUrl)URL.revokeObjectURL(state.coverObjectUrl);
   state.coverObjectUrl="";$("spacesCoverFile").value="";$("spacesCoverUrl").value="";
   refreshCoverPreview();
   coverNotice(scene.label+" cover selected. It is built in, so it always saves with your Space.");
  });
  gallery.append(choice);
 }
 const emojiRow=$("spacesCoverEmojis");
 for(const emoji of COVER_EMOJIS){
  const choice=el("button",emoji,"space-cover-emoji-choice");
  choice.type="button";choice.setAttribute("aria-label","Use "+emoji+" as the cover emoji");
  choice.addEventListener("click",()=>{$("spacesCoverEmoji").value=emoji;refreshCoverPreview()});
  emojiRow.append(choice);
 }
 $("spacesCoverFile").addEventListener("change",event=>{
  const file=event.currentTarget.files?.[0]||null;
  if(state.coverObjectUrl)URL.revokeObjectURL(state.coverObjectUrl);
  state.coverObjectUrl="";state.coverFile=null;
  if(!file){refreshCoverPreview();return}
  if(!file.type.startsWith("image/")){
   event.currentTarget.value="";
   coverNotice("That file is not a picture. Choose an image file for the cover.");
   refreshCoverPreview();return;
  }
  state.coverFile=file;
  state.coverObjectUrl=URL.createObjectURL(file);
  refreshCoverPreview();
  coverNotice(file.size>5*1024*1024?
   "That picture is over 5 MB and may not upload. A smaller picture works better.":
   "Cover picture ready. It uploads when you create the Space.");
 });
 $("spacesCoverUrl").addEventListener("input",refreshCoverPreview);
 $("spacesCoverEmoji").addEventListener("input",refreshCoverPreview);
 $("spacesCoverClear").addEventListener("click",()=>{
  clearCoverSelection();
  coverNotice("Cover cleared. A built-in cover is used automatically if you do not pick one.");
 });
 refreshCoverPreview();
}
// Resolve the chosen cover into what can be stored. Uploads go to the
// space-covers bucket when it exists; otherwise the picture stays a
// this-session preview only (data URLs are not accepted as cover_url).
async function resolveCoverForCreate(){
 const typedEmoji=$("spacesCoverEmoji").value.trim().slice(0,8);
 const scene=coverSceneById(state.coverSceneId);
 const link=safeCoverUrl($("spacesCoverUrl").value.trim());
 let coverUrl="",sessionOnly=false,notice="";
 if(state.coverFile){
  const file=state.coverFile;
  const extension=(file.name.split(".").pop()||"jpg").toLowerCase().replace(/[^a-z0-9]/g,"")||"jpg";
  const path=state.user.id+"/"+Date.now()+"-"+Math.random().toString(36).slice(2,10)+"."+extension;
  const upload=await supabase.storage.from("space-covers")
   .upload(path,file,{contentType:file.type||"image/jpeg",upsert:false})
   .catch(error=>({error}));
  if(!upload.error){
   coverUrl=supabase.storage.from("space-covers").getPublicUrl(path).data.publicUrl;
  }else{
   coverUrl=state.coverObjectUrl;sessionOnly=true;
   notice="Your cover picture could not be uploaded, so only you will see it in this visit. Pick a built-in cover or paste a picture link for a cover everyone can see.";
  }
 }else if(link){
  coverUrl=link;
 }else if(scene){
  coverUrl="scene:"+scene.id;
 }
 return {cover_url:coverUrl||null,cover_emoji:typedEmoji||scene?.emoji||null,sessionOnly,notice};
}
async function createRoom(event){
 event.preventDefault();if(!authRequired()||state.busy)return;
 const form=event.currentTarget,f=Object.fromEntries(new FormData(form).entries());
 if(f.timing==="now"&&!state.audioConfigured){
  alertStatus("Live audio is not configured. You can schedule a Space, but cannot go live yet.","error");return;
 }
 const now=new Date();
 const starts=f.timing==="now"?now:new Date(f.starts_at);
 if(!Number.isFinite(starts.getTime())||starts.getTime()<now.getTime()-60000) {
  alertStatus("Choose a valid start time in the future.","error");return;
 }
 for(const key of ["post_id","community_id","workspace_id"])if(f[key]&&!validId(f[key])){
  alertStatus("The related "+key+" must be a valid record ID.","error");return}
 if($("spacesCoverUrl").value.trim()&&!safeCoverUrl($("spacesCoverUrl").value.trim())){
  alertStatus("The cover picture link must be a valid http or https link.","error");return;
 }
 state.busy=true;$("spacesSubmit").disabled=true;
 try{
  if(f.timing==="now")await prepareMicrophone();
  await syncObservedRegion(supabase);
  const cover=await resolveCoverForCreate();
  const baseRoom={
   owner_id:state.user.id,title:f.title.trim(),description:f.description.trim(),
   visibility:f.visibility,starts_at:starts.toISOString(),capacity:Number(f.capacity),
   max_duration_minutes:Number(f.duration),allow_requests:f.allow_requests==="true",
    speaking_mode:f.speaking_mode==="request"?"request":"open",
   workspace_id:f.workspace_id||null,post_id:f.post_id||null,community_id:f.community_id||null
  };
  let insertResult=await supabase.from("spaces_rooms").insert({
   ...baseRoom,
   cover_url:cover.sessionOnly?null:cover.cover_url,
   cover_emoji:cover.cover_emoji,
   gifts_enabled:$("spacesGiftsEnabled").checked,
   chat_enabled:$("spacesChatEnabled").checked
  }).select("id").single();
  let coverStored=true;
  if(insertResult.error&&(isMissingSchemaError(insertResult.error)||
     ["23514","22001"].includes(String(insertResult.error.code||"")))){
   // Cover/gift/chat columns are not on the database yet: create the room
   // with the original fields and keep the cover for this session.
   coverStored=false;
   insertResult=await supabase.from("spaces_rooms").insert(baseRoom).select("id").single();
  }
  const room=success(insertResult);
  if(cover.cover_url||cover.cover_emoji)
   state.sessionCovers.set(room.id,{cover_url:cover.cover_url,cover_emoji:cover.cover_emoji});
  if(cover.notice)coverNotice(cover.notice);
  else if(!coverStored&&(cover.cover_url||cover.cover_emoji))
   coverNotice("Your Space was created. Covers are not saved on the server yet, so this cover shows for your visit only.");
  if(f.timing==="now"){
   const started=success(await supabase.rpc("spaces_start",{p_room:room.id}));
   if(!started)throw Error("Room created but could not go live. Open it to start when eligible.");
  }
  form.reset();
  // A session-only cover keeps its object URL alive for the room banner.
  if(cover.sessionOnly){state.coverObjectUrl="";state.coverFile=null}
  clearCoverSelection();showCreate(false);await loadRooms();await openRoom(room.id,{enableMic:f.timing==="now"});
  alertStatus(f.timing==="now"?"Your live Space is open. Your mic starts automatically after browser permission.":"Space scheduled. You will go live when you enter at its start time.","success");
 }catch(e){alertStatus(e.message||"Could not create Space.","error")}
 finally{state.busy=false;$("spacesSubmit").disabled=false}
}
async function openRoom(id,{enableMic=false,joinImmediately=false}={}){
 if(!validId(id))return;
 await leave();
 stopSpaceClock();
 state.room=null;
 state.participants=[];
 state.activeSpeakerIds.clear();
 state.speakingStatusHint="";
 state.pinnedSpeakerId=null;
 state.chatMessages=[];state.lastChatBody="";
 renderPeople();renderChat();
 state.roomId=id;
 $("spacesDiscovery").hidden=true;$("spaceDetail").hidden=false;
 $("spaceTitle").textContent="Loading Space…";$("spaceSourceLinks").replaceChildren();
 await refreshRoom();
 history.replaceState({}, "", "spaces.html?room="+encodeURIComponent(id)+(q.get("mini")==="1"?"&mini=1":""));
 // A live Space host always enters their own room. Audio popouts with
 // explicit join intent connect automatically so visitors can browse freely.
 const hostIsLive=state.user?.id===state.room?.owner_id&&state.room?.status==="live";
 // A separate listening popout stays muted unless its owner is the host.
 const audioWindowRequested=q.get("mini")==="1"&&q.get("join")==="1";
 // A scheduled Space opens on air automatically for the creator when it is due.
 if(state.user?.id===state.room?.owner_id&&state.room?.status==="scheduled"&&
   Date.now()>=Date.parse(state.room.starts_at)&&state.audioConfigured){
  await goLive();return;
 }
 if((hostIsLive||audioWindowRequested||joinImmediately)&&state.room?.status==="live"&&
    !roomExpired(state.room)){
   if(!state.audioConfigured){
    alertStatus("Live audio is temporarily unavailable. Refresh or try again soon.","error");
    audioStatus("Live audio provider is unavailable; no one has been connected.");
    return;
   }
   // Preserve the speaker's actual mute choice when moving to a separate window.
   await join({enableMic:audioWindowRequested?q.get("speak")==="1":true});
 }
}
async function refreshRoom(){
 if(!state.roomId)return;
 const result=await queryRoomsWithFallback(columns=>supabase.from("spaces_rooms")
  .select(columns).eq("id",state.roomId).maybeSingle());
 if(result.error){alertStatus(result.error.message,"error");return}
 if(!result.data){state.room=null;stopSpaceClock();$("spaceTitle").textContent="Private Space";
  $("spaceDescription").textContent="Sign in and use Join to enter a valid link-only or invitation-only room.";
  $("spaceCoverBanner").hidden=true;
  configureControls();dispatchSpaceContext();return;
 }
 if("pinned_speaker_id" in result.data)
  state.pinnedSpeakerId=validId(result.data.pinned_speaker_id)?result.data.pinned_speaker_id:null;
 state.room=result.data;renderDetail();startSpaceClock();await loadPeople();void loadChat();
}
function renderDetail(){
 const r=state.room;if(!r)return;
 $("spaceTitle").textContent=r.title;
 $("spaceDescription").textContent=r.description||"Live technology conversation";
 $("spaceLiveBadge").textContent=roomExpired(r)?"TIME LIMIT REACHED":r.status==="live"?"● LIVE":r.status==="scheduled"?"◷ UPCOMING":"ENDED";
 $("spaceLiveBadge").classList.toggle("space-upcoming-badge",r.status!=="live");
 $("spaceMeta").textContent=dateLabel(r.starts_at)+" · "+r.visibility+" · "+r.capacity+
 " seats · "+r.max_duration_minutes+" min max";
 const links=$("spaceSourceLinks");links.replaceChildren();
 if(r.post_id){const a=el("a","Read connected article","btn ghost sm");a.href="post.html?id="+encodeURIComponent(r.post_id);links.append(a)}
 if(r.community_id){const a=el("a","Community discussions","btn ghost sm");a.href="discussion.html";links.append(a)}
 if(r.workspace_id){const a=el("a","Team workspace","btn ghost sm");a.href="team-workspaces.html";links.append(a)}
 const banner=$("spaceCoverBanner");
 banner.hidden=false;
 paintCover(banner,$("spaceCoverBannerImg"),$("spaceCoverBannerEmoji"),r);
 // Gifts and chat default to on when their columns do not exist yet.
 $("spaceGiftPanel").hidden=r.gifts_enabled===false;
 renderChatChrome();
 configureControls();
 dispatchSpaceContext();
}
function configureControls(){
 const room=state.room,host=Boolean(room&&state.user?.id===room.owner_id);
 const live=room?.status==="live",scheduled=room?.status==="scheduled";
 $("spaceJoin").hidden=state.joined||state.joining||Boolean(room&&(room.status!=="live"||roomExpired(room)));
 $("spaceStart").hidden=!host||!scheduled||!state.audioConfigured;
 $("spaceEnd").hidden=!host;
 $("spaceEnd").textContent=room?.status==="ended"?"Confirm audio stopped":"End room";
 $("spaceLeave").hidden=!state.joined;
 const popout=$("spacePopout");
 popout.hidden=q.get("mini")==="1"||!state.user||!state.audioConfigured||
  !state.joined||!state.livekit||!room||room.status!=="live"||roomExpired(room);
 const isTalking=["host","speaker"].includes(state.role)&&
   state.livekit?.localParticipant?.isMicrophoneEnabled===true;
 if(state.roomId)popout.href="spaces.html?room="+encodeURIComponent(state.roomId)+
   "&mini=1&join=1&speak="+(isTalking?"1":"0");
 popout.textContent=isTalking?"🎙 Keep talking while browsing":"🎧 Keep listening while browsing";
 $("spaceReport").hidden=!state.joined;
 const mic=$("spaceMic"),liveMic=state.livekit?.localParticipant?.isMicrophoneEnabled===true;
 mic.hidden=!state.joined||!state.livekit||!["host","speaker"].includes(state.role);
 mic.textContent=liveMic?"🎙 Mic on · Mute":"🎙 Mic off · Speak";
 mic.classList.toggle("is-live",liveMic);
 mic.setAttribute?.("aria-pressed",String(liveMic));
 $("spaceActionDock")?.classList?.toggle("is-connected",Boolean(state.livekit));
 $("spaceRoleNotice").textContent=state.joined?
  (state.role==="host"?"You are hosting":state.role==="speaker"?"You are on stage":"You are listening"):
  host&&live?"Connecting you as host":"Ready for your Space";
 $("spaceJoinHint").textContent=state.joined?
  (state.role==="listener"?"You're listening. Request host approval to talk.":
   liveMic?"Your mic is live. Others can hear you.":"Your microphone is off. Tap Mic to talk."):
  room?.speaking_mode==="open"?"Join once and your mic activates after permission.":
  "Join to listen; ask the host before speaking.";
 $("spaceJoin").textContent=!state.user?"Sign in to join":host?"🎙 Reconnect as host":state.joining?"Joining…":"🎙 Join live";
 $("spaceAsk").hidden=!state.joined||state.role!=="listener"||!room?.allow_requests;
 // Hosts also need a recovery path when their audio connection drops.
 const reconnect=$("spaceReconnect");
 reconnect.hidden=!state.joined||!live||roomExpired(room)||
   (state.role==="host"&&Boolean(state.livekit));
 reconnect.textContent=state.livekit?"↻ Refresh speaking access":"↻ Reconnect audio";
 $("spaceHostPanel").hidden=!host;
 if(host)void loadRequests();
}
async function loadPeople(){
 if(!state.roomId||!state.room)return;
 const response=await supabase.from("spaces_participants").select("user_id,role,state,last_seen_at")
 .eq("room_id",state.roomId).eq("state","present").limit(50);
 if(response.error){audioStatus("Participants unavailable: "+response.error.message);return}
 const cutoff=Date.now()-120000;
 state.participants=(response.data||[]).filter(p=>Date.parse(p.last_seen_at)>=cutoff);
 const ids=state.participants.map(p=>p.user_id).filter(validId);
 if(ids.length){
  const profiles=await supabase.from("public_profiles").select("id,display_name,username,avatar_url,is_verified,verification_tier,verification_expires_at,frame_style")
  .in("id",ids).limit(50);
  if(!profiles.error)for(const p of profiles.data||[])state.profiles.set(p.id,p);
 }
 renderPeople();
}
function renderPeople(){
 const isHost=Boolean(state.user?.id&&state.user.id===state.room?.owner_id);
 const render=(container,people,spotlight=false)=>{
  container.replaceChildren();
  for(const [index,p] of people.entries()){
   const isFeatured=spotlight&&index===0;
   const isPinned=state.pinnedSpeakerId===p.user_id;
   const isSpeaking=state.activeSpeakerIds.has(p.user_id);
   const profile=state.profiles.get(p.user_id),name=profile?.username||"Member";
   const row=el("div","",(isFeatured?"space-person space-speaking-spotlight":"space-person")+
    (isSpeaking?" is-speaking":"")+(isPinned?" is-pinned":""));
   const avatar=el("span","","space-person-avatar"),who=el("strong");
   avatar.innerHTML=verifiedAvatar(profile?.avatar_url,profile,{size:isFeatured?"xl":"lg",alt:name+" avatar"});
   who.innerHTML=verifiedName(name,profile,{compact:true});
   if(isPinned)row.append(el("span","PINNED","space-pin-badge"));
   if(isFeatured&&isSpeaking)row.append(el("span","● ON AIR","space-speaking-live"));
   else if(isFeatured)row.append(el("span","ON STAGE","space-speaking-live space-stage-badge"));
   else if(isSpeaking)row.append(el("span","● Speaking","space-speaking-now"));
   row.append(avatar,who,el("small",p.role));
   if(isFeatured&&isSpeaking){
    const wave=el("span","","space-speaking-wave");
    wave.setAttribute("aria-hidden","true");
    for(let i=0;i<5;i++)wave.append(el("i"));
    row.append(wave);
   }
   if(state.joined&&p.user_id!==state.user?.id){
    const muted=state.mutedUsers.has(p.user_id);
    row.append(button(muted?"Unmute here":"Mute for me",()=>{
      if(state.mutedUsers.has(p.user_id))state.mutedUsers.delete(p.user_id);
      else state.mutedUsers.add(p.user_id);
      for(const audio of $("spaceAudioElements").querySelectorAll("audio[data-speaker-id]"))
       if(audio.dataset.speakerId===p.user_id)audio.muted=state.mutedUsers.has(p.user_id);
      void loadPeople();
    }));
   }
   if(state.joined&&isHost){
    if(p.role!=="listener")
     row.append(button(isPinned?"Unpin":"Pin",()=>void togglePinSpeaker(p.user_id)));
    if(p.user_id!==state.user?.id){
     if(p.role==="listener")
      row.append(button("Make speaker",()=>void setParticipantRole(p.user_id,"speaker")));
     else if(p.role==="speaker")
      row.append(button("Move to listeners",()=>void setParticipantRole(p.user_id,"listener")));
     row.append(button("Remove",()=>void removeParticipant(p.user_id)));
    }
   }
   container.append(row);
  }
 };
 const eligible=state.participants.filter(p=>p.role!=="listener");
 const active=eligible.filter(p=>state.activeSpeakerIds.has(p.user_id));
 // A pinned speaker holds the spotlight even while quiet; otherwise the
 // first person actually talking is featured, as before.
 const pinned=eligible.find(p=>p.user_id===state.pinnedSpeakerId)||null;
 const spotlightPerson=pinned||active[0]||null;
 const stage=spotlightPerson?[spotlightPerson,...active.filter(p=>p!==spotlightPerson)]:[];
 const ready=eligible.filter(p=>!state.activeSpeakerIds.has(p.user_id)&&p!==spotlightPerson);
 const listeners=state.participants.filter(p=>p.role==="listener");
 render($("spacesActiveSpeakers"),stage,true);
 render($("spacesSpeakers"),ready);
 render($("spacesListeners"),listeners);
 $("spaceActiveCount").textContent=active.length+" speaking";
 $("spaceSpeakerCount").textContent=ready.length+" ready";
 $("spaceListenerCount").textContent=String(listeners.length);
 if(!stage.length){
  const empty=el("div","","space-no-active-speaker");
  const art=el("span","🎙","space-no-active-icon");
  art.setAttribute?.("aria-hidden","true");
  empty.append(
   art,
   el("strong","No active speaker","space-no-active-title"),
   el("span",state.speakingStatusHint||"It's quiet for now. Someone will light up this stage when they start speaking.","space-no-active-description")
  );
  $("spacesActiveSpeakers").append(empty);
 }
 for(const [id,items,label] of [
  ["spacesSpeakers",ready,"No other speakers waiting."],
  ["spacesListeners",listeners,"No listeners yet."]]){
  if(!items.length)$(id).append(el("p",label,"space-empty-group"));
 }
 // Server-approved listeners become active speakers without manually enabling mic.
 const self=state.participants.find(p=>p.user_id===state.user?.id);
 if(state.joined&&state.role==="listener"&&self?.role==="speaker"&&
    !state.refreshingSpeaking&&Date.now()-state.lastSpeakerUpgradeAt>12000){
   state.lastSpeakerUpgradeAt=Date.now();state.refreshingSpeaking=true;
   void refreshSpeaking().finally(()=>{state.refreshingSpeaking=false});
 }
 // A speaker the host moved to listeners gives up the mic on reconnect.
 if(state.joined&&state.role==="speaker"&&self?.role==="listener"&&
    !state.refreshingSpeaking&&Date.now()-state.lastSpeakerUpgradeAt>12000){
   state.lastSpeakerUpgradeAt=Date.now();state.refreshingSpeaking=true;
   void refreshSpeaking().finally(()=>{state.refreshingSpeaking=false});
 }
}
async function togglePinSpeaker(userId){
 if(!validId(userId)||state.user?.id!==state.room?.owner_id)return;
 const next=state.pinnedSpeakerId===userId?null:userId;
 state.pinnedSpeakerId=next;
 renderPeople();
 const name=state.profiles.get(userId)?.username||"Speaker";
 const result=await rpcWithNameFallback(
  ["spaces_pin_speaker","spaces_host_pin_speaker"],{p_room:state.roomId,p_user:next});
 if(result.error)
  alertStatus((next?name+" is pinned on your screen.":"Pin removed on your screen.")+
   " Server pinning is not available yet, so other people may not see it.","error");
 else
  alertStatus(next?name+" is pinned to the stage.":"Pin removed.","success");
}
async function setParticipantRole(userId,role){
 if(!validId(userId)||state.user?.id!==state.room?.owner_id)return;
 const name=state.profiles.get(userId)?.username||"Member";
 try{
  const okay=success(await rpcWithNameFallback(
   ["spaces_set_participant_role","spaces_host_set_participant_role"],
   {p_room:state.roomId,p_user:userId,p_role:role}));
  if(okay===false)throw Error("That change was not accepted.");
  await loadPeople();
  alertStatus(role==="speaker"?name+" can speak now. Their mic connects automatically.":
   name+" moved to listeners.","success");
 }catch(error){
  alertStatus(isMissingSchemaError(error)?
   "Changing roles from here is not available on the server yet. "+
    (role==="speaker"?"Ask "+name+" to request the mic, then approve the request.":
     name+" keeps speaking access until they leave or you remove them."):
   (error.message||"Could not change that role."),"error");
 }
}
// Live chat. Messages load from spaces_chat_messages when that table exists;
// before it lands, chat still works on this device and is labelled local-only.
const CHAT_BLOCKED_WORDS=["fuck","shit","bitch","bastard","asshole","dickhead","nigger","nigga","faggot","retard","whore","slut","kill yourself","kys","free money","crypto giveaway","double your money","send me your password","wire transfer"];
function chatEnabled(){return state.room?.chat_enabled!==false}
function chatNotice(message){$("spaceChatNotice").textContent=message}
function renderChatChrome(){
 const enabled=chatEnabled(),section=$("spaceChat");
 section.hidden=!state.room;
 $("spaceChatForm").hidden=!enabled;
 $("spaceChatInput").disabled=!enabled;
 $("spaceChatSend").disabled=!enabled;
 if(!enabled)chatNotice("Chat is off for this Space. The host turned it off.");
 else if(state.chatAvailable===false)
  chatNotice("Chat is not saved on the server yet, so messages here are only on this device. Be kind — no spam or abuse.");
 else chatNotice(state.joined?
  "Chat with people in this Space. Be kind — no spam or abuse.":
  "Join this Space to send chat messages. Be kind — no spam or abuse.");
}
function renderChat(){
 const list=$("spaceChatMessages"),nearBottom=
  list.scrollHeight-list.scrollTop-list.clientHeight<90;
 list.replaceChildren();
 if(!state.chatMessages.length)
  list.append(el("p",chatEnabled()?"No chat messages yet. Say hello when you join.":"Chat is off for this Space.","space-chat-empty"));
 for(const message of state.chatMessages){
  const row=el("div","","space-chat-message"+(message.user_id===state.user?.id?" is-mine":""));
  const profile=state.profiles.get(message.user_id);
  const head=el("div","","space-chat-head");
  head.append(el("strong",profile?.username?"@"+profile.username:"Member"));
  const when=new Date(message.created_at);
  head.append(el("small",Number.isFinite(when.getTime())?
   when.toLocaleTimeString([],{hour:"2-digit",minute:"2-digit"}):""));
  if(message.localOnly)head.append(el("small","only on this device","space-chat-local"));
  row.append(head,el("p",message.body));
  list.append(row);
 }
 $("spaceChatCount").textContent=state.chatMessages.length+
  (state.chatMessages.length===1?" message":" messages");
 if(nearBottom)list.scrollTop=list.scrollHeight;
}
async function loadChat(){
 if(!state.roomId||!state.room||!chatEnabled()||state.chatLoading)return;
 if(state.chatAvailable===false){renderChatChrome();renderChat();return}
 const roomId=state.roomId;
 state.chatLoading=true;
 try{
  const result=await supabase.from("spaces_chat_messages")
   .select("id,room_id,sender_id,body,created_at")
   .eq("room_id",roomId).order("created_at",{ascending:false}).limit(50);
  if(roomId!==state.roomId)return;
  if(result.error){
   if(isMissingSchemaError(result.error)){
    state.chatAvailable=false;
    for(const message of state.chatMessages)message.localOnly=true;
   }else chatNotice("Chat could not load right now. Your messages on this device are still shown.");
   renderChatChrome();renderChat();return;
  }
  state.chatAvailable=true;
  const server=(result.data||[]).slice().reverse()
   .filter(message=>validId(message.sender_id)&&typeof message.body==="string")
   .map(message=>({...message,user_id:message.sender_id}));
  // Keep local messages the server has not echoed back yet; drop the
  // optimistic copy once the saved row appears.
  const pending=state.chatMessages.filter(message=>message.localOnly&&
   !server.some(saved=>saved.user_id===message.user_id&&saved.body===message.body&&
    Math.abs(Date.parse(saved.created_at)-Date.parse(message.created_at))<120000));
  state.chatMessages=[...server,...pending].slice(-80);
  const missing=[...new Set(state.chatMessages.map(m=>m.user_id)
   .filter(id=>validId(id)&&!state.profiles.get(id)?.username))];
  if(missing.length){
   const profiles=await supabase.from("public_profiles")
    .select("id,username,avatar_url,is_verified,verification_tier,verification_expires_at,frame_style")
    .in("id",missing).limit(50);
   if(!profiles.error)for(const profile of profiles.data||[])
    state.profiles.set(profile.id,{...(state.profiles.get(profile.id)||{}),...profile});
  }
  if(roomId!==state.roomId)return;
  renderChatChrome();renderChat();
 }finally{state.chatLoading=false}
}
function chatFilterProblem(body){
 const normalized=body.toLowerCase()
  .replace(/0/g,"o").replace(/1/g,"i").replace(/3/g,"e")
  .replace(/4/g,"a").replace(/5/g,"s").replace(/7/g,"t")
  .replace(/[@]/g,"a").replace(/[$]/g,"s");
 const wordsOnly=" "+normalized.replace(/[^a-z ]+/g," ")+" ";
 for(const blocked of CHAT_BLOCKED_WORDS)
  if(wordsOnly.includes(" "+blocked+" ")||normalized.includes(blocked))
   return "That message was blocked by the chat filter. Keep it kind and clean.";
 const links=body.match(/https?:\/\/|www\.|\b[a-z0-9-]+\.(com|net|org|io|xyz|top|click|link)\b/gi)||[];
 if(links.length>1)return "One link per message, please. That keeps chat free of spam.";
 if(/(.)\1{14,}/.test(body))return "That message looks like spam. Try saying it normally.";
 return "";
}
async function sendChat(event){
 event.preventDefault();
 const input=$("spaceChatInput"),body=input.value.trim().slice(0,300);
 if(!body)return;
 if(!chatEnabled()){chatNotice("Chat is off for this Space.");return}
 if(!state.joined||!state.user){
  chatNotice("Join this Space first, then you can send chat messages.");return;
 }
 const now=Date.now();
 if(now-state.lastChatSentAt<2000){
  chatNotice("Slow down a little — one message every two seconds.");return;
 }
 if(body===state.lastChatBody&&now-state.lastChatSentAt<30000){
  chatNotice("You just sent that. Try a new message.");return;
 }
 const problem=chatFilterProblem(body);
 if(problem){chatNotice(problem);return}
 state.lastChatSentAt=now;state.lastChatBody=body;
 input.value="";
 const local={id:"local-"+now+"-"+Math.random().toString(36).slice(2,8),
  room_id:state.roomId,user_id:state.user.id,body,
  created_at:new Date(now).toISOString(),localOnly:state.chatAvailable!==true};
 state.chatMessages=[...state.chatMessages,local].slice(-80);
 renderChat();
 $("spaceChatMessages").scrollTop=$("spaceChatMessages").scrollHeight;
 if(state.chatAvailable===false){renderChatChrome();return}
 const result=await supabase.from("spaces_chat_messages")
  .insert({room_id:state.roomId,sender_id:state.user.id,body});
 if(result.error){
  local.localOnly=true;
  if(isMissingSchemaError(result.error))state.chatAvailable=false;
  else chatNotice("That message could not be saved, so it is only on this device.");
  renderChatChrome();renderChat();
 }else{
  state.chatAvailable=true;
  void loadChat();
 }
}
async function authenticateRoom(){
 const session=success(await supabase.auth.getSession()).session;
 if(!session?.access_token)throw Error("Sign in again to connect audio.");
 const resp=await fetch("/.netlify/functions/spaces-token",{
  method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+session.access_token},
  body:JSON.stringify({roomId:state.roomId}),cache:"no-store"
 });
 const result=await resp.json().catch(()=>({}));
 if(!resp.ok)throw Error(result.error||"Live audio authorization failed");
 return result;
}
async function startAudio({enableMic=false}={}){
 if(!window.LivekitClient)throw Error("Live audio library is unavailable on this network.");
 const grant=await authenticateRoom(),sdk=window.LivekitClient;
 const livekit=new sdk.Room({audioCaptureDefaults:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}});
 livekit.on(sdk.RoomEvent.TrackSubscribed,(track,publication,participant)=>{
  if(track.kind!==sdk.Track.Kind.Audio)return;
  const node=track.attach();node.autoplay=true;node.dataset.spaceAudio="true";
  const userId=String(participant?.identity||"").replace(/^u_/,"");
  node.dataset.speakerId=userId;
  node.muted=state.mutedUsers.has(userId);
  $("spaceAudioElements").append(node);
 });
 livekit.on(sdk.RoomEvent.TrackUnsubscribed,track=>{for(const node of track.detach())node.remove()});
 livekit.on(sdk.RoomEvent.ActiveSpeakersChanged,speakers=>{
  state.activeSpeakerIds=new Set(speakers.map(p=>String(p.identity||"").replace(/^u_/,"")).filter(validId));
  state.speakingStatusHint="";
  renderPeople();
 });
 livekit.on(sdk.RoomEvent.DataReceived,(payload,participant,kind,topic)=>{
  if(topic==="gifts"&&payload.byteLength<=256){try{const data=JSON.parse(new TextDecoder().decode(payload));if(data?.type==="gift")window.dispatchEvent(new CustomEvent("blipmood:gift-received",{detail:{giftId:String(data.giftId||""),sender:state.profiles.get(String(participant?.identity||"").replace(/^u_/,""))?.username||"A listener"}}))}catch{}return}
  if(topic!=="reactions"||payload.byteLength>128)return;
  try{
   const data=JSON.parse(new TextDecoder().decode(payload));
   if(data?.type==="reaction"&&["🔥","😂","👏","🙌","💯"].includes(data.emoji)){
    const id=String(participant?.identity||"").replace(/^u_/,"");
    $("reactionNotice").textContent=data.emoji+" from "+(state.profiles.get(id)?.username||"a listener");
   }
  }catch{}
 });
 livekit.on(sdk.RoomEvent.ParticipantConnected,()=>void loadPeople());
 livekit.on(sdk.RoomEvent.ParticipantDisconnected,()=>void loadPeople());
 livekit.on(sdk.RoomEvent.Disconnected,()=>{
  if(state.livekit!==livekit)return;
  state.livekit=null;
  state.activeSpeakerIds.clear();
  state.speakingStatusHint="Audio disconnected. Reconnect to hear this Space.";
  renderPeople();
  $("spaceAudioElements").replaceChildren();
  configureControls();
  audioStatus("Audio disconnected. Use Reconnect to restore playback or microphone.");
  alertStatus("Space membership retained, but audio disconnected.","error");
 });
 let micError="";
 try{
  await livekit.connect(grant.server_url,grant.participant_token);
  const shouldEnable=enableMic&&["host","speaker"].includes(grant.role);
  if(shouldEnable){
   try{
    await livekit.localParticipant.setMicrophoneEnabled(true);
    state.micPermissionError="";
   }catch(error){
    micError=state.micPermissionError||"Microphone could not start. Check browser permissions, or tap Mic to retry.";
   }
  }
  state.desiredMic=livekit.localParticipant.isMicrophoneEnabled===true;
 }catch(error){
  livekit.disconnect();
  throw error;
 }
 state.livekit=livekit;state.role=grant.role;
 if(q.get("mini")==="1"){
   publishSpacePresence();
   if(presenceInterval)clearInterval(presenceInterval);
   presenceInterval=setInterval(publishSpacePresence,12000);
 }
 $("spacePlayAudio").hidden=Boolean(livekit.canPlaybackAudio);
 audioStatus(micError||("Audio connected as "+grant.role+". "+
  (state.desiredMic?"Microphone live. Everyone in this Space can hear you.":
  grant.role==="listener"?"You're listening. Ask the host to speak.":"Microphone off. Tap Mic to retry.")));
 configureControls();
}
async function connectJoinedRoom({enableMic=false}={}){
 try{
  await startAudio({enableMic});return true;
 }catch(error){
  if(state.livekit){const failed=state.livekit;state.livekit=null;failed.disconnect()}
  audioStatus("Could not connect audio: "+(error.message||"Unavailable")+". Use Reconnect to retry.");
  configureControls();return false;
 }
}
async function join({enableMic=false}={}){
 if(!authRequired()||!state.roomId||state.joined||state.joining)return;
 if(!state.audioConfigured){
  alertStatus("Live audio isn't available right now. Retry when audio is configured.","error");
  return;
 }
 state.joining=true;configureControls();
 alertStatus("Joining the Space…");
 try{
  // Permission belongs to the user and browser; request during the Join action.
  if(enableMic&&(state.user?.id===state.room?.owner_id||
   state.room?.speaking_mode==="open"||state.role==="speaker")&&
   !state.micPermissionError&&Date.now()-state.micPreparedAt>45000){
   await prepareMicrophone();
  }
  state.role=success(await supabase.rpc("spaces_join",{p_room:state.roomId}));
  if(!state.role)throw Error("Room access was not granted.");
  state.joined=true;
  await refreshRoom();
  const connected=await connectJoinedRoom({enableMic});
  startPolling();
  alertStatus(connected?(state.livekit?.canPlaybackAudio===false?"Joined! Tap Play audio below to hear speakers.":state.desiredMic?"You're live! Microphone is on.":
   state.role==="listener"?"Listening live. Ask to speak when ready.":
   "You're in. Mic is off; allow microphone permission to speak."):
   "Room joined, but audio did not connect. Use Reconnect to try again.",
   connected?"success":"error");
 }catch(error){alertStatus(error.message||"Unable to join.","error")}
 finally{state.joining=false;configureControls();renderChatChrome();dispatchSpaceContext();}
}
function stopPolling(){
 if(state.heartbeat)clearInterval(state.heartbeat);if(state.poll)clearInterval(state.poll);
 state.heartbeat=null;state.poll=null;
}
function startPolling(){
 stopPolling();
 state.heartbeat=setInterval(async()=>{
  if(!state.joined)return;
  const result=await supabase.rpc("spaces_heartbeat",{p_room:state.roomId});
  if(result.error||!result.data){
   audioStatus("Room session ended or cannot be verified; disconnecting.");
   await leave();
  }
 },45000);
 state.poll=setInterval(async()=>{await loadPeople();await loadChat();if(state.role==="host")await loadRequests()},15000);
}
async function leave(callRpc=true){
 stopPolling();clearSpacePresence();
 if(state.livekit){
  // Clear the active connection before intentional disconnect: the LiveKit
  // Disconnected callback must not report a user-initiated Leave as failure.
  const existing=state.livekit;state.livekit=null;
  await existing.localParticipant.setMicrophoneEnabled(false).catch(()=>{});
  existing.disconnect();
 }
 $("spaceAudioElements").replaceChildren();$("spacePlayAudio").hidden=true;
 state.activeSpeakerIds.clear();
 state.speakingStatusHint="";
 handoffRequested=false;
 if(handoffTimer)clearTimeout(handoffTimer);
 if(callRpc&&state.joined&&state.roomId&&state.user)
  await supabase.rpc("spaces_leave",{p_room:state.roomId}).catch(()=>{});
 state.joined=false;state.role="listener";state.desiredMic=false;configureControls();
 renderChatChrome();dispatchSpaceContext();
}
async function goLive(){
 if(!state.roomId)return;
 if(!state.audioConfigured){alertStatus("Live audio is not configured. Schedule the room until audio is connected.","error");return;}
 try{await prepareMicrophone();const okay=success(await supabase.rpc("spaces_start",{p_room:state.roomId}));
  if(!okay)throw Error("Space cannot start yet or has already ended.");
  await refreshRoom();await loadRooms();if(!state.joined)await join({enableMic:true});alertStatus("Your Space is live.","success");
 }catch(e){alertStatus(e.message||"Could not start.","error")}
}
async function providerControl(action,userId=null){
 const session=success(await supabase.auth.getSession()).session;
 if(!session?.access_token)throw Error("Sign in again to use host audio controls.");
 const response=await fetch("/.netlify/functions/spaces-control",{
  method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+session.access_token},
  body:JSON.stringify({roomId:state.roomId,action,userId}),cache:"no-store"
 });
 const result=await response.json().catch(()=>({}));
 if(!response.ok)throw Error(result.error||"Audio provider has not confirmed this action.");
 return result;
}
async function endRoom(){
 if(!state.roomId||!state.room||!confirm("End this room and disconnect everyone?"))return;
 try{
  const wasScheduled=state.room.status==="scheduled";
  if(state.room.status!=="ended"){
   const okay=success(await supabase.rpc("spaces_end",{p_room:state.roomId}));
   if(!okay)throw Error("Room was already ended.");
  }
  // An already-ended room can still have LiveKit tracks after a failed
  // provider shutdown. Allow the host to confirm/retry DeleteRoom.
  if(!wasScheduled){
   if(!state.audioConfigured)throw Error("Audio provider is unavailable to confirm shutdown.");
   await providerControl("end");
  }
  await leave();await refreshRoom();
  alertStatus(wasScheduled?"Scheduled room cancelled.":"Room and audio shutdown confirmed.","success");
 }catch(e){
  await refreshRoom();
  alertStatus("The room may be ended in the database, but audio shutdown was not confirmed: "+
   (e.message||"Unknown failure")+". Use Confirm audio stopped to retry.","error");
 }
}
async function removeParticipant(userId){
 if(!validId(userId)||state.user?.id!==state.room?.owner_id)return;
 if(!confirm("Remove this participant from the live room?"))return;
 try{
  const removed=success(await supabase.rpc("spaces_remove_participant",{p_room:state.roomId,p_user:userId}));
  if(!removed)throw Error("Participant has already left.");
  await providerControl("remove",userId);
  await loadPeople();
  alertStatus("Participant removed from voice and room.","success");
 }catch(e){
  await loadPeople();
  alertStatus("Participant blocked in database. Audio removal confirmation: "+e.message,"error");
 }
}
async function requestMic(){
 try{success(await supabase.rpc("spaces_request_speaker",{p_room:state.roomId}));
  alertStatus("Request sent. If approved, your mic starts automatically once access is granted.","success");
 }catch(e){alertStatus(e.message||"Request failed.","error")}
}
async function refreshSpeaking(){
 if(!state.joined||!state.roomId)return;
 try{
  const heartbeat=await supabase.rpc("spaces_heartbeat",{p_room:state.roomId});
  if(heartbeat.error||!heartbeat.data)throw Error("Room session expired. Leave and rejoin.");
  const restoreMic=state.desiredMic||state.role==="listener";
  await leave(false);
  state.role=success(await supabase.rpc("spaces_join",{p_room:state.roomId}));
  if(!state.role)throw Error("Room access renewal was denied.");
  state.joined=true;
  const connected=await connectJoinedRoom({enableMic:restoreMic});
  startPolling();renderChatChrome();dispatchSpaceContext();
  alertStatus(connected?"Audio reconnected; microphone preference restored where allowed.":
   "Room access restored, but audio remains unavailable. Try Reconnect again.",
   connected?"success":"error");
 }catch(error){
  audioStatus(error.message||"Could not renew audio.");
  alertStatus(error.message||"Reconnect failed. Leave and rejoin.","error");
 }
}
async function loadRequests(){
 if(!state.room||state.user?.id!==state.room.owner_id)return;
 const roomId=state.room.id,loadId=++state.speakerRequestLoadId;
 const response=await supabase.from("spaces_speaker_requests").select("user_id,status")
  .eq("room_id",roomId).eq("status","pending").limit(25);
 if(loadId!==state.speakerRequestLoadId||state.room?.id!==roomId)return;
 if(response.error){alertStatus("Could not load speaking requests. Please retry.","error");return}
 // Pending requesters may not be current room participants, so the
 // participant-only identity cache cannot resolve all their names.
 const requests=(response.data||[]).filter(item=>validId(item.user_id));
 const missingIds=[...new Set(requests.map(item=>item.user_id).filter(id=>!state.profiles.get(id)?.username))];
 if(missingIds.length){
  const profiles=await supabase.from("public_profiles").select("id,username,avatar_url,is_verified,verification_tier,verification_expires_at,frame_style")
   .in("id",missingIds).limit(25);
  if(loadId!==state.speakerRequestLoadId||state.room?.id!==roomId)return;
  if(!profiles.error)for(const profile of profiles.data||[]){
   state.profiles.set(profile.id,{...(state.profiles.get(profile.id)||{}),...profile});
  }
 }
 const queue=$("spaceRequests");queue.replaceChildren();
 if(!requests.length){queue.append(el("p","No pending requests.","studio-muted"));return}
 for(const item of requests){
  const profile=state.profiles.get(item.user_id);
  // Never expose UUIDs or email addresses as display-name fallbacks.
  const username=typeof profile?.username==="string"&&/^[A-Za-z0-9_.]{3,32}$/.test(profile.username)
   ?profile.username:null;
  const row=el("div","","studio-row space-speaker-request");
  const identity=el("div","","space-request-identity");
  if(profile?.avatar_url){
   const avatar=el("span","","space-request-avatar");
   avatar.innerHTML=verifiedAvatar(profile.avatar_url,profile,{size:"sm",alt:username?"@"+username+" avatar":"Member avatar"});
   identity.append(avatar);
  }
  identity.append(el("strong",username?"@"+username:"Member (username unavailable)"));
  row.append(identity);
  for(const [title,approved] of [["Approve",true],["Decline",false]]){
   row.append(button(title,async()=>{
    try{success(await supabase.rpc("spaces_review_speaker",{p_room:roomId,p_user:item.user_id,p_approve:approved}));
     await loadRequests();await loadPeople();alertStatus("Request "+(approved?"approved":"declined")+". The speaker will connect automatically.","success")}
    catch(e){alertStatus(e.message||"Could not review speaking request.","error")}
   }));
  }
  queue.append(row);
 }
}
async function inviteListener(event){
 event.preventDefault();if(!state.room)return;
 const field=event.currentTarget.elements.username,username=field.value.trim();
 if(!/^[A-Za-z0-9_.]{3,32}$/.test(username))return;
 try{
  const person=success(await supabase.from("public_profiles").select("id").eq("username",username).maybeSingle());
  if(!person)throw Error("Username not found");
  success(await supabase.rpc("spaces_invite",{p_room:state.room.id,p_user:person.id}));
  field.value="";alertStatus("Invitation saved. Share the private room link with this member.","success");
 }catch(e){alertStatus(e.message||"Could not invite listener.","error")}
}
async function shareRoom(){
 const url=location.origin+"/spaces.html?room="+encodeURIComponent(state.roomId);
 try{if(navigator.share)await navigator.share({title:state.room?.title||"Live Space",url});
 else{await navigator.clipboard.writeText(url);alertStatus("Room link copied.","success")}}
 catch(e){if(e.name!=="AbortError")alertStatus("Unable to share link.","error")}
}
async function react(symbol){
 if(!state.joined||!state.livekit){
  alertStatus("Connect to live audio to send reactions.","error");return;
 }
 if(Date.now()-state.lastReactionAt<2500)return;
 state.lastReactionAt=Date.now();
 try{
  await state.livekit.localParticipant.publishData(
    new TextEncoder().encode(JSON.stringify({type:"reaction",emoji:symbol})),
    {reliable:false,topic:"reactions"}
  );
  $("reactionNotice").textContent=symbol+" Sent";
 }catch(error){alertStatus("Reaction unavailable on this connection.","error")}
}
window.addEventListener("blipmood:gift-send",async e=>{if(state.joined&&state.livekit){try{await state.livekit.localParticipant.publishData(new TextEncoder().encode(JSON.stringify({type:"gift",giftId:e.detail.giftId})),{reliable:true,topic:"gifts"})}catch{}}});
async function init(){
 await loadAudioCapabilities();
 state.user=await getCurrentUser().catch(()=>null);
 if(!state.user)alertStatus("You can browse public rooms. Sign in to speak or host.");
 else {alertStatus(state.audioConfigured?"Explore or create a live Space. Your mic starts automatically in open-mic rooms.":"You can schedule Spaces, but live audio is not configured yet.");await loadWorkspaces()}
 const linkedPost=q.get("post"),linkedCommunity=q.get("community");
 await loadRelatedChoices();
 const linkedProject=q.get("project");
 if(state.user&&validId(linkedProject)){
  const project=await supabase.from("team_studio_projects")
   .select("title,body,workspace_id").eq("id",linkedProject).maybeSingle();
  if(!project.error&&project.data){
   $("spacesCreateForm").elements.title.value=project.data.title.slice(0,120);
   $("spacesCreateForm").elements.description.value=(project.data.body||"").slice(0,700);
   const select=$("spacesWorkspace");
   if([...select.options].some(option=>option.value===project.data.workspace_id))
    select.value=project.data.workspace_id;
   showCreate(true);
  }
 }
 if(state.user&&validId(linkedPost)&&!validId(linkedProject)){
  const article=await supabase.from("posts").select("title,status").eq("id",linkedPost).maybeSingle();
  if(!article.error&&article.data?.status==="published"){
   $("spacesCreateForm").elements.title.value=("Discussion: "+article.data.title).slice(0,120);
   showCreate(true);
  }
 }
 if(q.has("post")||q.has("workspace")||q.has("community")||q.has("project"))setTab("here");
 await loadRooms();
 const selected=q.get("room");
 if(validId(selected)){await openRoom(selected,{joinImmediately:q.get("join")==="1"})}
}
$("spacesCreateToggle").addEventListener("click",()=>{if(authRequired())showCreate(true)});
$("spacesCancel").addEventListener("click",()=>showCreate(false));
$("spacesTiming").addEventListener("change",updateSpaceForm);
$("spacesSpeakingMode").addEventListener("change",updateSpaceForm);
$("spacesCreateForm").addEventListener("submit",createRoom);
$("spacesRefresh").addEventListener("click",()=>void loadRooms());
document.querySelectorAll("[data-space-tab]").forEach(b=>b.addEventListener("click",()=>setTab(b.dataset.spaceTab)));
$("spaceBack").addEventListener("click",async()=>{
 await leave();stopSpaceClock();state.roomId=null;state.room=null;
 state.pinnedSpeakerId=null;state.chatMessages=[];
 $("spaceDetail").hidden=true;$("spacesDiscovery").hidden=false;
 dispatchSpaceContext();
 history.replaceState({},"","spaces.html");await loadRooms();
});
$("spaceShare").addEventListener("click",()=>void shareRoom());
$("spaceReport").addEventListener("click",()=>{
 if(!state.joined)return;
 $("spaceReportDialog").showModal();
 $("spaceReportReason").focus();
});
$("spaceReportCancel").addEventListener("click",()=>$("spaceReportDialog").close());
$("spaceReportForm").addEventListener("submit",async event=>{
 event.preventDefault();
 if(!state.joined||!state.user?.id||!validId(state.roomId))return;
 const form=event.currentTarget,reason=form.elements.reason.value.trim();
 if(reason.length<10||reason.length>500)return;
 const submit=event.submitter;submit.disabled=true;
 try{
  const result=await supabase.from("spaces_reports").insert({
   room_id:state.roomId,reporter_id:state.user.id,reason
  });
  if(result.error)throw result.error;
  form.reset();$("spaceReportDialog").close();
  alertStatus("Your report was received for moderation review.","success");
 }catch(error){alertStatus(error.message||"Unable to submit report.","error")}
 finally{submit.disabled=false}
});
$("spaceStart").addEventListener("click",goLive);
$("spaceEnd").addEventListener("click",endRoom);
$("spaceJoin").addEventListener("click",()=>{
 if(!state.user){
  if(state.roomId)location.href="login.html?next="+encodeURIComponent("/spaces.html?room="+state.roomId+"&join=1");
  else alertStatus("Select a live room to join.","error");
  return;
 }
 void join({enableMic:true});
});
$("spaceLeave").addEventListener("click",async()=>{await leave();alertStatus("Left the room.","success")});
$("spacePopout").addEventListener("click",()=>{
 // Let the real link open a persistent window. Handoff only after that window
 // confirms a connected audio track. Do NOT revoke the shared DB membership.
 if(!state.joined||!state.livekit)return;
 handoffRequested=true;
 if(handoffTimer)clearTimeout(handoffTimer);
 audioStatus("Opening your persistent Space window. Keep it open while browsing.");
 handoffTimer=setTimeout(()=>{
  if(!handoffRequested)return;
  handoffRequested=false;
  audioStatus("The separate audio window has not connected. This page is still your Space; try again.");
 },18000);
});
$("spacePlayAudio").addEventListener("click",async()=>{
 if(!state.livekit)return;
 try{await state.livekit.startAudio();$("spacePlayAudio").hidden=true;
  audioStatus(state.desiredMic?"Playback enabled. Your microphone is live.":"Playback enabled. Your mic is muted or you are listening.")}
 catch(e){audioStatus("Sound could not start: "+e.message)}
});
$("spaceAsk").addEventListener("click",requestMic);
$("spaceReconnect").addEventListener("click",refreshSpeaking);
$("spaceMic").addEventListener("click",async()=>{
 if(!state.livekit)return;
 try{const next=!state.livekit.localParticipant.isMicrophoneEnabled;
  await state.livekit.localParticipant.setMicrophoneEnabled(next);
  state.desiredMic=next;
  if(next)state.micPermissionError="";
  publishSpacePresence();
  configureControls();
  audioStatus(next?"Microphone live; other listeners can hear you.":"Microphone muted.");
 }catch(e){audioStatus("Unable to enable microphone: "+e.message)}
});
document.querySelectorAll("[data-react]").forEach(b=>b.addEventListener("click",()=>void react(b.dataset.react)));
$("spaceInviteForm").addEventListener("submit",inviteListener);
$("spaceChatForm").addEventListener("submit",sendChat);
initCoverEditor();
// Cross-tab handoff and a small command channel for the site-wide mini player.
window.addEventListener("storage",event=>{
 if(event.key===SPACE_PRESENCE_KEY&&handoffRequested){
  let info=null;try{info=JSON.parse(event.newValue||"null")}catch{}
  if(info?.roomId===state.roomId&&info.owner!==POPUP_OWNER&&info.connected===true&&
      Date.now()-info.seen<12000){
   handoffRequested=false;if(handoffTimer)clearTimeout(handoffTimer);
   void leave(false).then(()=>{
    audioStatus("Your Space continues in the separate window. Browse Blipmood while talking.");
    alertStatus("Your Space is still live. Use the floating controls while browsing.","success");
   });
  }
 }
 if(event.key===SPACE_COMMAND_KEY&&q.get("mini")==="1"){
  let command=null;try{command=JSON.parse(event.newValue||"null")}catch{}
  if(!command||command.owner!==POPUP_OWNER||command.roomId!==state.roomId||
     Math.abs(Date.now()-command.at)>15000||command.id===lastRemoteCommand)return;
  lastRemoteCommand=command.id;
  if(command.action==="leave"&&state.joined){
   void leave().then(()=>audioStatus("Left your Space. Close this audio window when ready."));
  }else if(command.action==="toggle-mic"&&state.livekit&&["host","speaker"].includes(state.role)){
   void (async()=>{
    try{
     const mic=state.livekit.localParticipant;
     const next=!mic.isMicrophoneEnabled;
     await mic.setMicrophoneEnabled(next);
     state.desiredMic=next;publishSpacePresence();configureControls();
     audioStatus(next?"Your mic is live.":"Your mic is muted.");
    }catch(error){audioStatus("Could not switch microphone: "+(error?.message||"permission denied"))}
   })();
  }
 }
});
window.addEventListener("visibilitychange",()=>{
 if(!document.hidden&&state.roomId)updateSpaceClock();
});
window.addEventListener("pageshow",()=>{
 if(state.roomId)updateSpaceClock();
});
window.addEventListener("pagehide",()=>{stopSpaceClock();stopPolling();clearSpacePresence();if(state.livekit)state.livekit.disconnect()});
init().catch(e=>alertStatus(e.message||"Could not load Live Spaces.","error"));