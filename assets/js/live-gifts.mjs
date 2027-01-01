// Live gifts for Blipmood Spaces.
//
// Catalogue: loaded from Supabase `gift_catalogue` (active rows, sort_order)
// when available; the bundled GIFTS list below is the offline/demo fallback
// and keeps its exported shape for tests. Sending uses the atomic
// `send_live_gift` RPC when a Space context (room + host + joined) and a
// real QB wallet are present; otherwise it runs on a clearly labelled demo
// balance. Clients never update balances directly.
export const GIFTS=[
{id:"rose-dome",name:"Rose Dome",qb:2,video:"assets/gifts/01-rose-dome-green-screen.mp4",thumb:"assets/gifts/thumbs/01-rose-dome-green-screen.jpg"},
{id:"heart",name:"Heart",qb:5,video:"assets/gifts/02-heart-green-screen.mp4",thumb:"assets/gifts/thumbs/02-heart-green-screen.jpg"},
{id:"crown",name:"Crown",qb:25,video:"assets/gifts/03-crown-green-screen.mp4",thumb:"assets/gifts/thumbs/03-crown-green-screen.jpg"},
{id:"diamond",name:"Diamond",qb:50,video:"assets/gifts/04-diamond-green-screen.mp4",thumb:"assets/gifts/thumbs/04-diamond-green-screen.jpg"},
{id:"rocket",name:"Rocket",qb:100,video:"assets/gifts/05-rocket-green-screen.mp4",thumb:"assets/gifts/thumbs/05-rocket-green-screen.jpg"},
{id:"coin-shower",name:"Coin Shower",qb:200,video:"assets/gifts/06-coin-shower-green-screen.mp4",thumb:"assets/gifts/thumbs/06-coin-shower-green-screen.jpg"},
{id:"rosa-nebula",name:"Rosa Nebula",qb:1500,video:"assets/gifts/07-rosa-nebula-green-screen.mp4",thumb:"assets/gifts/thumbs/07-rosa-nebula-green-screen.jpg"},
{id:"lion",name:"Lion",qb:5000,video:"assets/gifts/08-lion-green-screen.mp4",thumb:"assets/gifts/thumbs/08-lion-green-screen.jpg"},
{id:"queen-universe",name:"Queen Universe",qb:10000,video:"assets/gifts/09-queen-universe-green-screen.mp4",thumb:"assets/gifts/thumbs/09-queen-universe-green-screen.jpg"}];
// Host share: catalogue rows may carry host_share_bps; default is 50%.
export const receiverQb=g=>{
 const bps=Number(g?.host_share_bps);
 return Math.floor(g.qb*(Number.isFinite(bps)&&bps>=0&&bps<=10000?bps/10000:0.5));
};
const fmt=n=>Number(n||0).toLocaleString("en-NG");
const $=id=>document.getElementById(id);
const reducedMotion=()=>typeof matchMedia!=="undefined"&&matchMedia("(prefers-reduced-motion: reduce)").matches;
// Drama tier 1 (small) .. 5 (room-stopping), from the catalogue when set.
export const giftTier=g=>{
 const t=Number(g?.tier);
 if(Number.isFinite(t)&&t>=1)return Math.min(5,Math.round(t));
 const qb=Number(g?.qb)||0;
 return qb>=10000?5:qb>=1500?4:qb>=200?3:qb>=25?2:1;
};

let catalogue=GIFTS.slice();
let balance=20000,hostEarned=0,queue=[],playing=false,selected=catalogue[0],quantity=1,history=[];
let context=null;          // {roomId,hostId,giftsEnabled,joined} from live-spaces
let supabase=null,userId=null,realWallet=false,sending=false;
let playToken=0,finishTimer=null,particleFrame=null;

const panel=()=>document.querySelector(".gift-panel");
const giftsOff=()=>Boolean(context?.roomId&&context.giftsEnabled===false);
const canSendReal=()=>Boolean(realWallet&&supabase&&userId&&context?.roomId&&context?.hostId&&context?.joined&&!giftsOff());
function notice(text){const n=$("giftNotice");if(n)n.textContent=text}

function render(){
 if(!$("giftBalance"))return;
 $("giftBalance").textContent=fmt(balance)+" QB"+(realWallet?"":" (demo)");
 $("giftHostEarned").textContent=fmt(hostEarned)+" QB"+(realWallet?"":" (demo)");
 $("giftQueue").textContent=queue.length?queue.length+" queued":"";
 const qc=$("giftQueueCount");
 if(qc){qc.hidden=!queue.length;qc.textContent=queue.length?"+"+queue.length+" queued":""}
 document.querySelectorAll(".gift-card").forEach(c=>{const on=c.dataset.gift===selected.id;c.classList.toggle("selected",on);c.setAttribute("aria-selected",String(on))});
 document.querySelectorAll("[data-qty]").forEach(b=>b.classList.toggle("selected",+b.dataset.qty===quantity));
 const total=selected.qb*quantity,host=receiverQb(selected)*quantity;
 if($("giftSelectedThumb"))$("giftSelectedThumb").src=selected.thumb||"";
 $("giftSelectedName").textContent=selected.name+" ×"+quantity;
 $("giftSelectedMeta").textContent=fmt(total)+" QB · host gets "+fmt(host)+" QB";
 const send=$("giftSend");
 const joinBlocked=Boolean(context?.roomId&&!context.joined&&!giftsOff());
 send.disabled=sending||joinBlocked||giftsOff();
 send.textContent=giftsOff()?"Gifts are off in this Space"
  :joinBlocked?"Join the Space to send gifts"
  :sending?"Sending…"
  :balance>=total?"Send "+selected.name+" · "+fmt(total)+" QB"
  :(realWallet?"Not enough QB · ":"Top up to send · ")+fmt(total)+" QB";
 send.classList.toggle("insufficient",balance<total);
 // Demo top-up/reset only make sense on the demo balance.
 for(const id of ["giftTopup","giftReset"]){
  const b=$(id);if(!b)continue;
  b.hidden=realWallet;b.disabled=realWallet;
 }
 const p=panel();
 if(p){p.hidden=giftsOff();p.classList.toggle("gift-panel-off",giftsOff())}
 const list=$("giftHistory");
 list.innerHTML=history.length?"":'<li class="gift-empty">No gifts sent yet in this demo.</li>';
 for(const h of history.slice(0,6)){
  const li=document.createElement("li");
  li.innerHTML="<img alt=''><div><strong></strong><span></span></div><b></b>";
  li.querySelector("img").src=h.thumb||"";
  li.querySelector("strong").textContent=h.text;
  li.querySelector("span").textContent=h.meta;
  li.querySelector("b").textContent=h.amount;
  list.append(li);
 }
}

function buildGrid(){
 const grid=$("giftGrid");if(!grid)return;
 grid.replaceChildren();
 for(const gift of catalogue){
  const b=document.createElement("button");
  b.type="button";b.className="gift-card gift-tier-"+giftTier(gift);b.dataset.gift=gift.id;b.setAttribute("role","option");
  b.innerHTML='<span class="gift-thumb"><img alt="" loading="lazy"></span><strong></strong><span class="gift-price"></span><small></small>';
  b.querySelector("img").src=gift.thumb||"";
  b.querySelector("strong").textContent=gift.name;
  b.querySelector(".gift-price").textContent=fmt(gift.qb)+" QB";
  b.querySelector("small").textContent="Host gets "+fmt(receiverQb(gift))+" QB";
  b.addEventListener("click",()=>{selected=gift;render();notice(gift.name+" selected — choose quantity and send.")});
  grid.append(b);
 }
}

// ---- Supabase catalogue + wallet (best effort; demo fallback stays) ----
async function loadSupabase(){
 if(supabase)return supabase;
 try{
  const mod=await import("./supabase.js");
  supabase=mod.supabase||null;
 }catch{supabase=null}
 return supabase;
}
function normaliseRow(row){
 const fallback=GIFTS.find(g=>g.id===row.id)||{};
 const qb=Number(row.price_qb??row.qb);
 if(!row.id||!row.name||!Number.isFinite(qb)||qb<=0)return null;
 return{
  id:String(row.id),name:String(row.name),qb,
  video:row.video_path||row.video||fallback.video||"",
  thumb:row.thumb_path||row.thumb_url||row.thumb||fallback.thumb||"",
  tier:row.tier??fallback.tier,
  host_share_bps:row.host_share_bps??fallback.host_share_bps
 };
}
async function loadCatalogue(){
 const client=await loadSupabase();if(!client)return;
 try{
  let result=await client.from("gift_catalogue").select("*").eq("active",true).order("sort_order",{ascending:true});
  if(result.error)result=await client.from("gift_catalogue").select("*").eq("active",true);
  if(result.error||!Array.isArray(result.data)||!result.data.length)return;
  const rows=result.data.map(normaliseRow).filter(Boolean);
  if(!rows.length)return;
  catalogue=rows;
  selected=catalogue.find(g=>g.id===selected.id)||catalogue[0];
  buildGrid();render();
 }catch{/* catalogue table/migration not there yet: keep fallback */}
}
async function refreshWallet(){
 realWallet=false;
 const client=await loadSupabase();if(!client)return;
 try{
  const {data:auth}=await client.auth.getUser();
  userId=auth?.user?.id||null;
  if(!userId){render();return}
  const {data,error}=await client.from("qb_wallets")
   .select("balance_qb,earned_qb").eq("user_id",userId).maybeSingle();
  if(error||!data){render();return} // no wallet row yet -> labelled demo
  // Only switch off the demo balance inside a real Space context; on the
  // demo page the labelled demo balance stays in charge.
  if(!context?.roomId||!context?.hostId){render();return}
  realWallet=true;
  balance=Number(data.balance_qb)||0;
  hostEarned=Number(data.earned_qb)||0;
 }catch{realWallet=false}
 render();
}

// ---- Fanfare: synth arpeggio scaled by tier, started inside the send
// click so browser autoplay rules allow it. ----
let audioCtx=null;
function fanfare(tier){
 if(reducedMotion())return;
 try{
  const AC=window.AudioContext||window.webkitAudioContext;if(!AC)return;
  audioCtx=audioCtx||new AC();
  if(audioCtx.state==="suspended")void audioCtx.resume();
  const base=[523.25,587.33,659.25,783.99,1046.5,1318.5,1567.98];
  const seq=base.slice(0,2+tier); // tier 1: 3 notes .. tier 5: 7 notes
  const now=audioCtx.currentTime;
  seq.forEach((freq,i)=>{
   const osc=audioCtx.createOscillator(),gain=audioCtx.createGain();
   osc.type=tier>=3?"triangle":"sine";osc.frequency.value=freq;
   const t=now+i*0.11;
   gain.gain.setValueAtTime(0.0001,t);
   gain.gain.exponentialRampToValueAtTime(0.12+0.02*tier,t+0.02);
   gain.gain.exponentialRampToValueAtTime(0.0001,t+0.55);
   osc.connect(gain).connect(audioCtx.destination);
   osc.start(t);osc.stop(t+0.6);
  });
 }catch{/* sound is decoration; never block a gift on it */}
}

// ---- Dramatic overlay ----
function ensureOverlayExtras(overlay){
 // spaces.html may provide these; create whatever is missing.
 const make=(tag,id,className)=>{
  let node=$(id);
  if(!node){node=document.createElement(tag);node.id=id;node.className=className;overlay.prepend(node)}
  return node;
 };
 const scenery=make("div","giftScenery","gift-scenery");
 scenery.setAttribute("aria-hidden","true");
 if(!scenery.querySelector(".gift-rays")){
  const rays=document.createElement("div");rays.className="gift-rays";scenery.append(rays);
  const sweep=document.createElement("div");sweep.className="gift-sweep";scenery.append(sweep);
 }
 const particles=make("canvas","giftParticles","gift-particles");
 particles.setAttribute("aria-hidden","true");
 let skip=$("giftSkip");
 if(!skip){
  skip=document.createElement("button");
  skip.id="giftSkip";skip.type="button";skip.className="gift-skip";skip.textContent="Skip";
  skip.setAttribute("aria-label","Skip this gift animation");
  overlay.append(skip);
 }
 skip.onclick=()=>finishCurrent();
 let qc=$("giftQueueCount");
 if(!qc){
  qc=document.createElement("div");qc.id="giftQueueCount";qc.className="gift-queue-count";
  qc.setAttribute("aria-live","polite");overlay.append(qc);
 }
 let still=$("giftStill");
 if(!still){
  still=document.createElement("img");still.id="giftStill";still.className="gift-still";still.alt="";
  still.hidden=true;overlay.append(still);
 }
 return{scenery,particles,skip,still};
}
function burstParticles(canvas,tier){
 cancelAnimationFrame(particleFrame);
 const ctx=canvas.getContext("2d");if(!ctx)return;
 canvas.width=innerWidth;canvas.height=innerHeight;
 const colors=["#fbbf24","#ec4899","#a78bfa","#38bdf8","#ffffff"];
 const parts=Array.from({length:26*tier},()=>({
  x:innerWidth/2+(Math.random()-0.5)*innerWidth*0.5,
  y:innerHeight*0.72,
  vx:(Math.random()-0.5)*(2+tier),
  vy:-(3+Math.random()*(4+tier*1.6)),
  r:1.5+Math.random()*(2+tier*0.7),
  c:colors[Math.floor(Math.random()*colors.length)],
  life:1,decay:0.006+Math.random()*0.01
 }));
 const step=()=>{
  ctx.clearRect(0,0,canvas.width,canvas.height);
  let alive=false;
  for(const p of parts){
   if(p.life<=0)continue;alive=true;
   p.x+=p.vx;p.y+=p.vy;p.vy+=0.045;p.life-=p.decay;
   ctx.globalAlpha=Math.max(0,p.life);ctx.fillStyle=p.c;
   ctx.beginPath();ctx.arc(p.x,p.y,p.r,0,Math.PI*2);ctx.fill();
  }
  ctx.globalAlpha=1;
  if(alive)particleFrame=requestAnimationFrame(step);
  else ctx.clearRect(0,0,canvas.width,canvas.height);
 };
 particleFrame=requestAnimationFrame(step);
}
function chroma(video,canvas,token){
 const ctx=canvas.getContext("2d",{willReadFrequently:true});if(!ctx)return;
 const draw=()=>{
  if(token!==playToken||video.paused||video.ended)return;
  if(canvas.width!==video.videoWidth){canvas.width=video.videoWidth||360;canvas.height=video.videoHeight||640}
  try{
   ctx.drawImage(video,0,0,canvas.width,canvas.height);
   const img=ctx.getImageData(0,0,canvas.width,canvas.height),d=img.data;
   for(let i=0;i<d.length;i+=4){const r=d[i],g=d[i+1],b=d[i+2],dom=g-Math.max(r,b);
    if(g>125&&dom>48)d[i+3]=0;
    else if(g>95&&dom>24){d[i+3]=Math.round(255*(1-(dom-24)/24));d[i+1]=Math.max(r,b)}
    else if(g>r&&g>b)d[i+1]=Math.max(r,b);
   }
   ctx.putImageData(img,0,0);
  }catch{return}
  requestAnimationFrame(draw);
 };
 video.addEventListener("play",()=>requestAnimationFrame(draw),{once:true});
}
function finishCurrent(){
 if(!playing)return;
 playToken++;
 clearTimeout(finishTimer);cancelAnimationFrame(particleFrame);
 const overlay=$("giftOverlay"),video=$("giftVideo");
 if(video){video.pause();video.removeAttribute("src");video.load?.()}
 if(overlay){overlay.hidden=true;overlay.className="gift-overlay"}
 const still=$("giftStill");if(still)still.hidden=true;
 playing=false;render();playNext();
}
async function playNext(){
 if(playing||!queue.length)return;
 const item=queue.shift();
 const gift=catalogue.find(g=>g.id===item.giftId)||GIFTS.find(g=>g.id===item.giftId);
 if(!gift){render();playNext();return}
 playing=true;render();
 const tier=giftTier(gift),token=++playToken;
 const overlay=$("giftOverlay"),video=$("giftVideo"),canvas=$("giftCanvas");
 if(!overlay||!video||!canvas){playing=false;return}
 const{particles,still}=ensureOverlayExtras(overlay);
 overlay.className="gift-overlay gift-tier-"+tier+(reducedMotion()?" gift-reduced":"");
 $("giftBanner").textContent=(item.sender||"You")+" sent "+gift.name+
  (item.quantity>1?" ×"+item.quantity:"")+
  " · host +"+fmt(receiverQb(gift)*(item.quantity||1))+" QB";
 overlay.hidden=false;render();
 const maxMs=reducedMotion()?2600:(5200+tier*1600);
 finishTimer=setTimeout(()=>{if(token===playToken)finishCurrent()},maxMs);
 if(reducedMotion()||!gift.video){
  // Static fallback: scenery + thumbnail + banner, no motion, no video.
  canvas.hidden=true;
  still.src=gift.thumb||"";still.hidden=!gift.thumb;
  return;
 }
 canvas.hidden=false;still.hidden=true;
 burstParticles(particles,tier);
 video.onended=()=>{if(token===playToken)finishCurrent()};
 video.onerror=()=>{if(token===playToken)finishCurrent()};
 video.src=gift.video;chroma(video,canvas,token);
 try{await video.play()}catch{if(token===playToken)finishCurrent()}
}
export function enqueueGift(giftId,sender="You",qty=1){
 if(!catalogue.some(g=>g.id===giftId)&&!GIFTS.some(g=>g.id===giftId))return;
 queue.push({giftId,sender,quantity:Math.max(1,Number(qty)||1)});
 render();playNext();
}

function recordSent(gift,qty,total,hostQb,demo){
 history.unshift({
  thumb:gift.thumb,
  text:"You sent "+gift.name+" ×"+qty,
  meta:"Host receives "+fmt(hostQb)+" QB"+(demo?" (demo)":""),
  amount:"-"+fmt(total)+" QB"
 });
 notice(gift.name+" ×"+qty+" sent · host receives "+fmt(hostQb)+" QB"+(demo?" (demo)":""));
 window.dispatchEvent(new CustomEvent("blipmood:gift-send",{
  detail:{giftId:gift.id,qb:total,quantity:qty,hostQb,demo}
 }));
 enqueueGift(gift.id,"You",qty);render();
}
export function sendGift(gift=selected,qty=quantity){
 qty=Math.max(1,Number(qty)||1);
 const total=gift.qb*qty,hostQb=receiverQb(gift)*qty;
 if(giftsOff()){notice("Gifts are turned off in this Space.");return false}
 if(context?.roomId&&!context.joined){notice("Join the Space first, then send gifts.");return false}
 fanfare(giftTier(gift)); // inside the click gesture, before any await
 if(canSendReal()){
  if(sending)return false;
  if(balance<total){notice("Not enough QB — you need "+fmt(total)+" QB for "+gift.name+" ×"+qty+".");render();return false}
  sending=true;render();
  const idempotency=(crypto?.randomUUID?crypto.randomUUID():
   "gift-"+Date.now()+"-"+Math.random().toString(36).slice(2));
  return supabase.rpc("send_live_gift",{
   p_room:context.roomId,p_host:context.hostId,p_gift:gift.id,
   p_idempotency:idempotency,p_quantity:qty
  }).then(async({error})=>{
   sending=false;
   if(error){
    notice("Gift could not be sent: "+(error.message||"please try again."));
    render();return false;
   }
   recordSent(gift,qty,total,hostQb,false);
   await refreshWallet(); // balances come from the server, never local math
   return true;
  }).catch(error=>{
   sending=false;
   notice("Gift could not be sent: "+(error?.message||"please try again."));
   render();return false;
  });
 }
 // Demo path: clearly labelled, no real money.
 if(balance<total){
  notice("Not enough demo QB — tap Top up demo to add 10,000 QB.");
  $("giftTopup")?.focus();render();return false;
 }
 balance-=total;hostEarned+=hostQb;
 recordSent(gift,qty,total,hostQb,true);
 return true;
}

function init(){
 const grid=$("giftGrid");if(!grid)return;
 buildGrid();
 document.querySelectorAll("[data-qty]").forEach(b=>b.addEventListener("click",()=>{quantity=+b.dataset.qty;render()}));
 $("giftSend")?.addEventListener("click",()=>{void sendGift()});
 $("giftTopup")?.addEventListener("click",()=>{
  if(realWallet)return;
  balance+=10000;notice("Demo top-up added: +10,000 QB. No real money.");render();
 });
 $("giftReset")?.addEventListener("click",()=>{
  if(realWallet)return;
  balance=20000;hostEarned=0;history=[];queue=[];
  notice("Demo reset — balance back to 20,000 QB.");render();
 });
 window.addEventListener("blipmood:gift-received",e=>{
  if(e.detail?.giftId)enqueueGift(e.detail.giftId,e.detail.sender||"A listener",e.detail.quantity||1);
 });
 window.addEventListener("blipmood:space-context",e=>{
  const d=e.detail||{};
  context={
   roomId:d.roomId||null,hostId:d.hostId||null,
   giftsEnabled:d.giftsEnabled,joined:Boolean(d.joined)
  };
  if(giftsOff())notice("Gifts are turned off in this Space.");
  render();
  if(context.roomId)void refreshWallet();
 });
 render();
 void loadCatalogue();
 void refreshWallet();
 if(new URLSearchParams(location.search).get("giftDemo")==="1"){
  const detail=$("spaceDetail"),discovery=$("spacesDiscovery");
  if(detail)detail.hidden=false;
  if(discovery)discovery.hidden=true;
  if($("spaceTitle"))$("spaceTitle").textContent="Live gift demo Space";
 }
}
if(typeof document!=="undefined")document.addEventListener("DOMContentLoaded",init);
