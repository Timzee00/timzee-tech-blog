// This site-wide mini player never acquires microphone access.
// One explicit, persistent Space window owns the LiveKit stream while
// ordinary Blipmood pages can be navigated or reloaded independently.
const key="timzee:space-window-v1";
const commandKey="timzee:space-command-v1";
const posKey="timzee:space-dock-pos-v1";
const ROOT="/spaces.html";
const ageLimitMs=90000;
const roomPattern=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const root=document.createElement("aside");
root.className="site-space-audio-dock";
root.id="siteSpaceAudioDock";
root.setAttribute("aria-label","Persistent Blipmood Space audio");
root.hidden=true;
// Header row doubles as the drag handle (buttons stay clickable).
const head=document.createElement("div");
head.className="space-dock-head";
head.tabIndex=0;
head.setAttribute("role","button");
head.setAttribute("aria-label","Move the Space mini player. Drag, or use arrow keys.");
const cover=document.createElement("img");
cover.className="space-dock-cover";
cover.alt="";
cover.hidden=true;
cover.addEventListener("error",()=>{cover.hidden=true});
const headText=document.createElement("div");
headText.className="space-dock-head-text";
const title=document.createElement("strong");
title.className="space-dock-title";
title.textContent="● LIVE SPACE";
const name=document.createElement("span");
name.className="space-dock-name";
const wave=document.createElement("span");
wave.className="space-dock-wave";
wave.setAttribute("aria-hidden","true");
for(let i=0;i<7;i++){
 const bar=document.createElement("span");
 bar.style.setProperty("--i",String(i));
 wave.append(bar);
}
headText.append(title,name);
head.append(cover,headText,wave);
const status=document.createElement("span");
status.className="space-dock-status";
status.setAttribute("aria-live","polite");
const actions=document.createElement("div");
actions.className="space-dock-actions";
const mic=document.createElement("button");
mic.type="button";mic.className="space-dock-mic";
const open=document.createElement("a");
open.href=ROOT;
open.target="timzee-space-audio";
open.rel="noopener noreferrer";
open.textContent="Open";
open.setAttribute("aria-label","Open your separate Space audio window");
const leave=document.createElement("button");
leave.type="button";leave.className="space-dock-leave";leave.textContent="Leave";
leave.setAttribute("aria-label","Leave live Space on your other audio window");
actions.append(mic,open,leave);
root.append(head,status,actions);
let current=null;
function validPresence(data){
 return data&&roomPattern.test(data.roomId||"")&&
  typeof data.owner==="string"&&data.owner.length>8&&
  data.connected===true&&Number.isFinite(data.seen)&&
  Math.abs(Date.now()-data.seen)<ageLimitMs;
}
function safeCoverUrl(value){
 // Presence may carry a room/host cover; only plain web/relative URLs.
 const url=String(value||"").trim();
 if(!url||url.length>600)return "";
 if(/^https?:\/\//i.test(url)||url.startsWith("/")||url.startsWith("assets/"))return url;
 return "";
}
function render(){
 let value=null;
 try{value=JSON.parse(localStorage.getItem(key)||"null")}catch{}
 if(!validPresence(value)){current=null;root.hidden=true;return}
 current=value;
 root.hidden=false;
 name.textContent=String(value.title||"Live conversation").slice(0,80);
 const coverUrl=safeCoverUrl(value.coverUrl||value.cover||value.thumb||value.avatarUrl);
 if(coverUrl){if(cover.src!==coverUrl)cover.src=coverUrl;cover.hidden=false}
 else{cover.hidden=true;cover.removeAttribute("src")}
 const allowed=value.role==="host"||value.role==="speaker";
 const isOn=allowed&&value.micOn===true;
 title.textContent=isOn?"● ON AIR · YOUR MIC IS LIVE":"● SPACE CONNECTED";
 status.textContent=allowed?
  (isOn?"Your voice can be heard":"Your microphone is muted"):
  "You're listening to this Space";
 // Waveform dances while audio is live; still when your own mic is muted.
 wave.classList.toggle("is-live",!allowed||isOn);
 wave.classList.toggle("is-muted",allowed&&!isOn);
 mic.hidden=!allowed;
 mic.textContent=isOn?"Mute mic":"Turn on mic";
 mic.setAttribute("aria-pressed",String(isOn));
 mic.setAttribute("aria-label",isOn?"Mute your Space microphone":"Unmute your Space microphone");
 open.href=ROOT+"?room="+encodeURIComponent(value.roomId)+"&mini=1";
 clampIntoViewport();
}
function sendCommand(action){
 const info=current;
 if(!validPresence(info))return;
 try{
  localStorage.setItem(commandKey,JSON.stringify({
   id:crypto.randomUUID(),roomId:info.roomId,owner:info.owner,
   action,at:Date.now()
  }));
  status.textContent=action==="leave"?"Sending leave request…":"Switching microphone…";
 }catch{status.textContent="Could not contact your Space window. Open it to manage audio."}
}
mic.addEventListener("click",()=>sendCommand("toggle-mic"));
leave.addEventListener("click",()=>sendCommand("leave"));

// ---- Dragging: pointer drag on the header, arrow keys when focused.
// Position is clamped inside the viewport (with a small safe margin) and
// remembered across pages; the CSS default corner is used until moved. ----
function viewport(){
 const vv=window.visualViewport;
 return{width:vv?.width||innerWidth,height:vv?.height||innerHeight};
}
function place(left,top,save=true){
 const{width,height}=viewport();
 const rect=root.getBoundingClientRect();
 const margin=8;
 const maxLeft=Math.max(margin,width-rect.width-margin);
 const maxTop=Math.max(margin,height-rect.height-margin);
 const x=Math.min(Math.max(margin,left),maxLeft);
 const y=Math.min(Math.max(margin,top),maxTop);
 root.style.left=x+"px";root.style.top=y+"px";
 root.style.right="auto";root.style.bottom="auto";
 root.classList.add("is-moved");
 if(save)try{localStorage.setItem(posKey,JSON.stringify({x,y}))}catch{}
 return{x,y};
}
function clampIntoViewport(){
 if(root.hidden||!root.classList.contains("is-moved"))return;
 const rect=root.getBoundingClientRect();
 place(rect.left,rect.top,false);
}
function restorePosition(){
 try{
  const pos=JSON.parse(localStorage.getItem(posKey)||"null");
  if(pos&&Number.isFinite(pos.x)&&Number.isFinite(pos.y))place(pos.x,pos.y,false);
 }catch{}
}
let drag=null;
head.addEventListener("pointerdown",event=>{
 if(event.button!==undefined&&event.button!==0)return;
 const rect=root.getBoundingClientRect();
 drag={id:event.pointerId,dx:event.clientX-rect.left,dy:event.clientY-rect.top,moved:false};
 head.setPointerCapture?.(event.pointerId);
});
head.addEventListener("pointermove",event=>{
 if(!drag||event.pointerId!==drag.id)return;
 drag.moved=true;
 root.classList.add("is-dragging");
 place(event.clientX-drag.dx,event.clientY-drag.dy,false);
});
const endDrag=event=>{
 if(!drag||event.pointerId!==drag.id)return;
 if(drag.moved){
  const rect=root.getBoundingClientRect();
  place(rect.left,rect.top,true);
 }
 drag=null;
 root.classList.remove("is-dragging");
};
head.addEventListener("pointerup",endDrag);
head.addEventListener("pointercancel",endDrag);
head.addEventListener("keydown",event=>{
 const step=event.shiftKey?32:12;
 const rect=root.getBoundingClientRect();
 const moves={ArrowLeft:[-step,0],ArrowRight:[step,0],ArrowUp:[0,-step],ArrowDown:[0,step]};
 const move=moves[event.key];
 if(!move)return;
 event.preventDefault();
 place(rect.left+move[0],rect.top+move[1],true);
});
window.addEventListener("resize",clampIntoViewport);
window.visualViewport?.addEventListener("resize",clampIntoViewport);

function mount(){
 if(!document.body)return;
 document.body.append(root);
 restorePosition();
 render();
}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",mount,{once:true});
else mount();
window.addEventListener("storage",event=>{if(event.key===key)render()});
window.addEventListener("pageshow",render);
window.setInterval(render,15000);
