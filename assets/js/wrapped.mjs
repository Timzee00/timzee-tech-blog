import { supabase, getCurrentUser } from "./supabase.js";

const today = new Date();
const currentYearRelease = new Date(`${today.getFullYear()}-12-15T00:00:00+01:00`);
const latestReleasedYear = today >= currentYearRelease ? today.getFullYear()-1 : today.getFullYear()-2;
const requestedYear = Number(new URLSearchParams(window.location.search).get("year"));
const WRAP_YEAR = Number.isInteger(requestedYear) && requestedYear >= 2026 && requestedYear <= Math.max(2026,latestReleasedYear)
  ? requestedYear : Math.max(2026,latestReleasedYear);
const RELEASE_AT = new Date(`${WRAP_YEAR+1}-12-15T00:00:00+01:00`);
const numberFormat = new Intl.NumberFormat(undefined,{notation:"compact",maximumFractionDigits:1});
const metricLabels = {
  posts_published:"Posts published",
  likes_received:"Likes received",
  comments_written:"Comments written",
  followers_gained:"Followers gained",
  videos_published:"Videos published",
  stories_published:"Stories posted",
  likes_given:"Likes given",
  community_threads_created:"Community contributions",
  video_watch_seconds:"Video watch time",
  content_completions:"Videos completed"
};
const gate = document.getElementById("wrappedGate");
const experience = document.getElementById("wrappedExperience");
const statusNode = document.getElementById("wrappedStatus");
let slides = [];
let activeSlide = 0;
let payload = null;
let profile = null;

function safeText(value,fallback="") {
  return typeof value === "string" ? value.trim().slice(0,120) : fallback;
}
function formatMetric(value) {
  const n = Number(value || 0);
  if (!Number.isFinite(n) || n < 0) return "0";
  return n >= 1000 ? numberFormat.format(n) : n.toLocaleString();
}
function setStatus(message) {
  if (statusNode) statusNode.textContent = message || "";
}
function updateCountdown() {
  const remaining = Math.max(0,RELEASE_AT.getTime()-Date.now());
  const days = Math.floor(remaining/86400000);
  const hours = Math.floor((remaining%86400000)/3600000);
  const minutes = Math.floor((remaining%3600000)/60000);
  document.getElementById("countDays").textContent = days.toLocaleString();
  document.getElementById("countHours").textContent = String(hours).padStart(2,"0");
  document.getElementById("countMinutes").textContent = String(minutes).padStart(2,"0");
}
function showGate() {
  document.title = `Blipmood Wrapped ${WRAP_YEAR} — Your year, in your mood`;
  const dateLabel = document.querySelector(".wrapped-gate-date");
  if(dateLabel) dateLabel.innerHTML = `15 DECEMBER ${WRAP_YEAR+1} <span>·</span> BLIPMOOD WRAPPED ${WRAP_YEAR}`;
  const yearLabel = document.getElementById("wrappedEditionYear");
  if(yearLabel) yearLabel.textContent = WRAP_YEAR;
  const gateCopy = document.getElementById("wrappedGateCopy");
  if(gateCopy) gateCopy.textContent = `We are collecting the moments that made your year on Blipmood. Your ${WRAP_YEAR} recap opens 15 December ${WRAP_YEAR+1}.`;
  gate.hidden = false;
  experience.hidden = true;
  updateCountdown();
  window.setInterval(updateCountdown,60000);
}
function showSlide(index) {
  activeSlide = Math.max(0,Math.min(slides.length-1,index));
  slides.forEach((slide,i)=>slide.classList.toggle("is-active",i===activeSlide));
  const bars = [...document.querySelectorAll("#wrappedProgress span")];
  bars.forEach((bar,i)=>{
    bar.classList.toggle("is-done",i<activeSlide);
    bar.querySelector("i").style.width = i===activeSlide ? "100%" : "";
  });
  document.getElementById("wrappedSlideLabel").textContent = String(activeSlide+1).padStart(2,"0")+" / "+String(slides.length).padStart(2,"0");
  document.getElementById("wrappedPrevious").disabled = activeSlide===0;
  document.getElementById("wrappedNext").disabled = activeSlide===slides.length-1;
}
function renderStats(metrics={}) {
  metrics.active_days=payload?.active_days ?? 0;
  document.querySelectorAll("[data-metric]").forEach(node=>{
    const key=node.dataset.metric;
    node.textContent=formatMetric(metrics[key]);
  });
  document.getElementById("wrappedLongestStreak").textContent=formatMetric(payload?.longest_streak)+" days";
  document.getElementById("wrappedPeakMonth").textContent=safeText(payload?.most_active_month,"Not enough data");
  document.getElementById("wrappedFavoriteFormat").textContent=safeText(payload?.favorite_format,"Not enough data");
  const coverageStart=payload?.coverage_start;
  const coverageEnd=payload?.coverage_end;
  const coverage=document.getElementById("wrappedCoverage");
  if(coverageStart && coverageEnd) {
    const start=new Date(coverageStart+"T12:00:00");
    const end=new Date(coverageEnd+"T12:00:00");
    coverage.textContent="Activity recorded from "+start.toLocaleDateString(undefined,{day:"numeric",month:"short"})+" to "+end.toLocaleDateString(undefined,{day:"numeric",month:"short"})+". Some early-year activity may not have been captured.";
  } else {
    coverage.textContent="Your recap reflects the activity available in Blipmood's records.";
  }
}
function renderInterests(items) {
  const target=document.getElementById("wrappedInterests");
  const note=document.getElementById("wrappedInterestNote");
  if(!Array.isArray(items) || !items.length) {
    note.textContent="Interest insights will appear when enough reliable viewing history is available.";
    return;
  }
  target.replaceChildren();
  items.slice(0,5).forEach((item,index)=>{
    const card=document.createElement("div");
    card.className="wrapped-interest-card "+["interest-one","interest-two","interest-three"][index%3];
    card.textContent=safeText(item.topic,"A topic you explored");
    target.append(card);
  });
  note.textContent="Based on recorded activity. Private messages and private community activity are not included.";
}
function renderProfile() {
  const display=safeText(profile?.display_name || profile?.username,"Your");
  document.getElementById("wrappedName").textContent=display;
  const fallback=document.getElementById("wrappedAvatarFallback");
  fallback.textContent=(display[0]||"B").toUpperCase();
  const avatar=document.getElementById("wrappedAvatar");
  const url=safeText(profile?.avatar_url);
  if(url && /^https:\/\//i.test(url)) {
    avatar.src=url;
    avatar.hidden=false;
    fallback.hidden=true;
    avatar.addEventListener("error",()=>{avatar.hidden=true;fallback.hidden=false;},{once:true});
  }
}
function renderWrapped(data) {
  document.title = `Blipmood Wrapped ${WRAP_YEAR} — Your year, in your mood`;
  const yearLabel = document.getElementById("wrappedEditionYear");
  if(yearLabel) yearLabel.textContent = WRAP_YEAR;
  payload=data || {};
  const metrics=payload.metrics || {};
  renderProfile();
  renderStats(metrics);
  renderInterests(payload.top_interests || []);
  gate.hidden=true;
  experience.hidden=false;
  slides=[...document.querySelectorAll(".wrapped-slide")];
  const progress=document.getElementById("wrappedProgress");
  progress.replaceChildren();
  slides.forEach(()=>{const bar=document.createElement("span");bar.append(document.createElement("i"));progress.append(bar);});
  showSlide(0);
}
async function loadWrapped() {
  const user=getCurrentUser();
  if(!user) {
    document.getElementById("wrappedGateCopy").textContent="Sign in to Blipmood to see your personal year in review.";
    document.getElementById("wrappedLoginLink").hidden=false;
    return;
  }
  try {
    const [profileResult,wrapResult]=await Promise.all([
      supabase.from("profiles").select("display_name,username,avatar_url").eq("id",user.id).maybeSingle(),
      supabase.rpc("get_my_blipmood_wrapped",{p_year:WRAP_YEAR})
    ]);
    if(profileResult.error) throw profileResult.error;
    profile=profileResult.data || {};
    if(wrapResult.error) {
      if(Date.now()<RELEASE_AT.getTime()) return;
      throw wrapResult.error;
    }
    renderWrapped(wrapResult.data);
  } catch(error) {
    console.warn("Wrapped could not be loaded:",error);
    setStatus("Your recap is not available yet. Please check back later.");
  }
}
function bindControls() {
  document.getElementById("wrappedPrevious").addEventListener("click",()=>showSlide(activeSlide-1));
  document.getElementById("wrappedNext").addEventListener("click",()=>showSlide(activeSlide+1));
  document.getElementById("wrappedStory").addEventListener("keydown",event=>{
    if(event.key==="ArrowRight") showSlide(activeSlide+1);
    if(event.key==="ArrowLeft") showSlide(activeSlide-1);
  });
  let touchStartX=0;
  const story=document.getElementById("wrappedStory");
  story.addEventListener("touchstart",event=>{touchStartX=event.changedTouches[0]?.clientX||0;},{passive:true});
  story.addEventListener("touchend",event=>{
    const delta=(event.changedTouches[0]?.clientX||0)-touchStartX;
    if(Math.abs(delta)>55) showSlide(activeSlide+(delta<0?1:-1));
  },{passive:true});
  document.getElementById("wrappedShare").addEventListener("click",async()=>{
    const shareData={title:`My Blipmood Wrapped ${WRAP_YEAR}`,text:"Here's my year on Blipmood.",url:window.location.href};
    try {
      if(navigator.share) await navigator.share(shareData);
      else if(navigator.clipboard?.writeText) {await navigator.clipboard.writeText(shareData.url);setStatus("Wrapped link copied.");}
      else setStatus("Sharing is not available in this browser.");
    } catch(error) {
      if(error?.name!=="AbortError") setStatus("Could not open the share sheet. Try copying the page link.");
    }
  });
  document.getElementById("wrappedDownload").addEventListener("click",downloadRecapCard);
}
function downloadRecapCard() {
  const canvas=document.createElement("canvas");
  canvas.width=1080;canvas.height=1350;
  const ctx=canvas.getContext("2d");
  if(!ctx) {setStatus("Your browser cannot create the recap card.");return;}
  const gradient=ctx.createLinearGradient(0,0,1080,1350);
  gradient.addColorStop(0,"#173c7b");gradient.addColorStop(.55,"#0b1d43");gradient.addColorStop(1,"#050d20");
  ctx.fillStyle=gradient;ctx.fillRect(0,0,1080,1350);
  ctx.fillStyle="#59e0e3";ctx.font="800 32px system-ui";ctx.fillText("blipmood.",80,105);
  ctx.fillStyle="#9fb1d2";ctx.font="700 20px system-ui";ctx.fillText("YOUR YEAR IN REVIEW",80,155);
  const name=safeText(profile?.display_name||profile?.username,"Your");
  ctx.fillStyle="#fff";ctx.font="800 72px system-ui";ctx.fillText(name.slice(0,22),80,290);
  ctx.fillStyle="#59e0e3";ctx.font="800 90px system-ui";ctx.fillText(String(WRAP_YEAR),80,390);
  const metrics=payload?.metrics||{};
  const cards=[["POSTS",metrics.posts_published],["LIKES RECEIVED",metrics.likes_received],["COMMENTS",metrics.comments_written],["FOLLOWERS GAINED",metrics.followers_gained]];
  cards.forEach((item,index)=>{
    const x=80+(index%2)*470,y=500+Math.floor(index/2)*250;
    ctx.fillStyle="#ffffff16";ctx.beginPath();ctx.roundRect(x,y,420,200,28);ctx.fill();
    ctx.fillStyle="#b9c9e5";ctx.font="700 22px system-ui";ctx.fillText(item[0],x+28,y+54);
    ctx.fillStyle="#fff";ctx.font="800 64px system-ui";ctx.fillText(formatMetric(item[1]),x+28,y+135);
  });
  ctx.fillStyle="#b9c9e5";ctx.font="24px system-ui";ctx.fillText("Your world. Your mood.",80,1190);
  ctx.fillStyle="#6f86ad";ctx.font="18px system-ui";ctx.fillText("blipmood.netlify.app",80,1240);
  const link=document.createElement("a");
  link.download=`blipmood-wrapped-${WRAP_YEAR}.png`;link.href=canvas.toDataURL("image/png");link.click();
  setStatus("Your Wrapped recap card has been saved.");
}
if(Date.now()<RELEASE_AT.getTime()) showGate();
bindControls();
if(Date.now()>=RELEASE_AT.getTime()) loadWrapped();
