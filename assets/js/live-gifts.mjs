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
export const receiverQb=g=>Math.floor(g.qb/2);
const fmt=n=>n.toLocaleString("en-NG");
let balance=20000,hostEarned=0,queue=[],playing=false,selected=GIFTS[0],quantity=1,history=[];
const $=id=>document.getElementById(id);
function render(){
 if(!$("giftBalance"))return;
 $("giftBalance").textContent=fmt(balance)+" QB";
 $("giftHostEarned").textContent=fmt(hostEarned)+" QB";
 $("giftQueue").textContent=queue.length?queue.length+" queued":"";
 document.querySelectorAll(".gift-card").forEach(c=>{const on=c.dataset.gift===selected.id;c.classList.toggle("selected",on);c.setAttribute("aria-selected",on)});
 document.querySelectorAll("[data-qty]").forEach(b=>b.classList.toggle("selected",+b.dataset.qty===quantity));
 const total=selected.qb*quantity,host=receiverQb(selected)*quantity;
 $("giftSelectedThumb").src=selected.thumb;$("giftSelectedName").textContent=selected.name+" ×"+quantity;
 $("giftSelectedMeta").textContent=fmt(total)+" QB · host gets "+fmt(host)+" QB";
 const send=$("giftSend");send.textContent=balance>=total?"Send "+selected.name+" · "+fmt(total)+" QB":"Top up to send · "+fmt(total)+" QB";
 send.classList.toggle("insufficient",balance<total);
 const list=$("giftHistory");
 list.innerHTML=history.length?"":'<li class="gift-empty">No gifts sent yet in this demo.</li>';
 for(const h of history.slice(0,6)){const li=document.createElement("li");li.innerHTML="<img alt=''><div><strong></strong><span></span></div><b></b>";li.querySelector("img").src=h.thumb;li.querySelector("strong").textContent=h.text;li.querySelector("span").textContent=h.meta;li.querySelector("b").textContent=h.amount;list.append(li)}
}
function chroma(video,canvas){
 const ctx=canvas.getContext("2d",{willReadFrequently:true});
 const draw=()=>{
  if(video.paused||video.ended)return;
  if(canvas.width!==video.videoWidth){canvas.width=video.videoWidth||360;canvas.height=video.videoHeight||640}
  ctx.drawImage(video,0,0,canvas.width,canvas.height);
  const img=ctx.getImageData(0,0,canvas.width,canvas.height),d=img.data;
  for(let i=0;i<d.length;i+=4){const r=d[i],g=d[i+1],b=d[i+2],dom=g-Math.max(r,b);
   if(g>125&&dom>48)d[i+3]=0;
   else if(g>95&&dom>24){d[i+3]=Math.round(255*(1-(dom-24)/24));d[i+1]=Math.max(r,b)}
   else if(g>r&&g>b)d[i+1]=Math.max(r,b);
  }
  ctx.putImageData(img,0,0);requestAnimationFrame(draw);
 };
 video.addEventListener("play",()=>requestAnimationFrame(draw),{once:true});
}
async function playNext(){
 if(playing||!queue.length)return;playing=true;
 const item=queue.shift();render();const gift=GIFTS.find(g=>g.id===item.giftId);
 const overlay=$("giftOverlay"),video=$("giftVideo"),canvas=$("giftCanvas");
 $("giftBanner").textContent=(item.sender||"You")+" sent "+gift.name+(item.quantity>1?" ×"+item.quantity:"")+" · host +"+fmt(receiverQb(gift)*(item.quantity||1))+" QB";
 overlay.hidden=false;video.src=gift.video;chroma(video,canvas);
 video.onended=()=>{overlay.hidden=true;playing=false;render();playNext()};
 try{await video.play()}catch{overlay.hidden=true;playing=false;playNext()}
}
export function enqueueGift(giftId,sender="You",qty=1){queue.push({giftId,sender,quantity:qty});render();playNext()}
export function sendGift(gift=selected,qty=quantity){
 const total=gift.qb*qty;
 if(balance<total){$("giftNotice").textContent="Not enough demo QB — tap Top up demo to add 10,000 QB.";$("giftTopup")?.focus();render();return false}
 balance-=total;hostEarned+=receiverQb(gift)*qty;
 history.unshift({thumb:gift.thumb,text:"You sent "+gift.name+" ×"+qty,meta:"Host receives "+fmt(receiverQb(gift)*qty)+" QB",amount:"-"+fmt(total)+" QB"});
 $("giftNotice").textContent=gift.name+" ×"+qty+" sent · host receives "+fmt(receiverQb(gift)*qty)+" QB (₦"+fmt(receiverQb(gift)*qty)+")";
 window.dispatchEvent(new CustomEvent("blipmood:gift-send",{detail:{giftId:gift.id,qb:total,quantity:qty}}));
 enqueueGift(gift.id,"You",qty);render();return true;
}
function init(){
 const grid=$("giftGrid");if(!grid)return;
 for(const gift of GIFTS){
  const b=document.createElement("button");b.type="button";b.className="gift-card";b.dataset.gift=gift.id;b.setAttribute("role","option");
  b.innerHTML='<span class="gift-thumb"><img alt="" loading="lazy"></span><strong></strong><span class="gift-price"></span><small></small>';
  b.querySelector("img").src=gift.thumb;b.querySelector("strong").textContent=gift.name;
  b.querySelector(".gift-price").textContent=fmt(gift.qb)+" QB · ₦"+fmt(gift.qb);
  b.querySelector("small").textContent="Host gets "+fmt(receiverQb(gift))+" QB";
  b.addEventListener("click",()=>{selected=gift;render();$("giftNotice").textContent=gift.name+" selected — choose quantity and send."});
  grid.append(b);
 }
 document.querySelectorAll("[data-qty]").forEach(b=>b.addEventListener("click",()=>{quantity=+b.dataset.qty;render()}));
 $("giftSend").addEventListener("click",()=>sendGift());
 $("giftTopup").addEventListener("click",()=>{balance+=10000;$("giftNotice").textContent="Demo top-up added: +10,000 QB. No real money.";render()});
 $("giftReset").addEventListener("click",()=>{balance=20000;hostEarned=0;history=[];queue=[];$("giftNotice").textContent="Demo reset — balance back to 20,000 QB.";render()});
 window.addEventListener("blipmood:gift-received",e=>{if(GIFTS.some(g=>g.id===e.detail?.giftId))enqueueGift(e.detail.giftId,e.detail.sender||"A listener",e.detail.quantity||1)});
 render();
 if(new URLSearchParams(location.search).get("giftDemo")==="1"){
  document.getElementById("spaceDetail").hidden=false;document.getElementById("spacesDiscovery").hidden=true;
  document.getElementById("spaceTitle").textContent="Live gift demo Space";
 }
}
if(typeof document!=="undefined")document.addEventListener("DOMContentLoaded",init);
