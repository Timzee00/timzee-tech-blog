// One information architecture for the desktop rail and mobile menu.
import { icon } from "./icons.js";
const PRIMARY_LINKS = [
  ["home", "Home", "/fyp.html"],
  ["search", "Discover", "/discover.html"],
  ["plus", "Create", "/create.html"],
  ["chat", "Messages", "/chat.html"],
  ["profile", "Profile", "/profile.html"]
];
const ROUTES = {
  home: new Set(["index.html", "fyp.html"]),
  search: new Set(["discover.html", "video.html", "videos.html", "discussion.html", "stories.html", "spaces.html", "marketplace.html", "novels.html", "my-tech.html", "launches.html"]),
  plus: new Set(["create.html", "creator-studio.html"]),
  chat: new Set(["chat.html", "ai-chat.html"]),
  profile: new Set(["profile.html", "settings.html", "blip-earn.html", "verify.html", "offline.html"])
};
const current = location.pathname.split("/").pop() || "index.html";
const safeSkip = new Set(["login.html", "welcome.html", "404.html"]);
function isActive(key) { return ROUTES[key]?.has(current) === true; }
function makeLinks() {
  return '<div class="bm-primary-links">' + PRIMARY_LINKS.map(([iconName, label, href]) =>
    '<a href="' + href + '" class="bm-rail-link' + (isActive(iconName) ? ' is-active' : '') +
    '"' + (isActive(iconName) ? ' aria-current="page"' : '') + '>' +
    '<span class="bm-rail-icon">' + icon(iconName) + '</span><span>' + label + '</span></a>'
  ).join("") + '</div>';
}
function install() {
  if (current === "video.html") return;
  if (safeSkip.has(current) || location.pathname.startsWith("/admin/") ||
    location.pathname.startsWith("/super/") || location.pathname.startsWith("/moderator/") ||
    location.pathname.startsWith("/author/")) return;
  if (document.getElementById("bmUnifiedRail")) return;
  const rail = document.createElement("aside");
  rail.id = "bmUnifiedRail"; rail.className = "bm-unified-rail";
  rail.innerHTML =
    '<a class="bm-rail-brand" href="/fyp.html" aria-label="Blipmood Home"><img data-bm-logo="wordmark" src="https://d2ol7oe51mr4n9.cloudfront.net/user_3JR5g6OD2PPsWciJ9XxM8Ue05wO/fc802f03-1c6f-4c85-ab4c-a31f4a6b2981.png" width="190" height="63" alt="" decoding="async"></a>' +
    '<nav aria-label="Primary navigation">' + makeLinks() + '</nav>' +
    '<div class="bm-rail-bottom"><span>One community. Many ways to connect.</span></div>';
  document.body.prepend(rail); document.body.classList.add("bm-has-unified-rail");
  const menu = document.getElementById("siteMenu");
  if (menu && !menu.querySelector(".bm-drawer-navigation")) {
    const wrapper = document.createElement("nav");
    wrapper.className = "bm-drawer-navigation"; wrapper.setAttribute("aria-label", "Primary navigation");
    wrapper.innerHTML = makeLinks();
    const original = menu.querySelector(".nav-pill");
    menu.insertBefore(wrapper, original || menu.querySelector(".site-menu-footer") || null);
  }
}
const css = document.createElement("style"); css.id = "bm-unified-navigation-styles";
css.textContent = `
.bm-unified-rail{position:fixed;top:0;left:0;bottom:0;width:232px;z-index:75;box-sizing:border-box;background:linear-gradient(170deg,#090e25,#12132a 62%,#071d29);border-right:1px solid #7886d02c;padding:18px 14px;display:none;flex-direction:column;min-height:0;color:#d5dbfa}
.bm-unified-rail nav{min-height:0;overflow-y:auto;overflow-x:hidden;padding-right:3px;scrollbar-width:thin}
.bm-rail-brand{display:flex;justify-content:center;align-items:center;height:68px;min-height:68px;padding:2px 6px 13px;text-decoration:none;box-sizing:border-box}
.bm-rail-brand img{width:100%;max-width:194px;height:auto;max-height:64px;object-fit:contain}
.bm-rail-brand:focus-visible{outline:3px solid #71e5f1;outline-offset:2px;border-radius:9px}
.bm-primary-links{display:grid;gap:7px;padding:8px 0}
.bm-rail-link{display:flex;align-items:center;gap:12px;min-height:48px;border-radius:13px;padding:10px 13px;font-size:.9rem;font-weight:750;color:inherit;text-decoration:none;box-sizing:border-box}
.bm-rail-link:hover,.bm-rail-link:focus-visible{background:#6758dc29;color:white}
.bm-rail-link.is-active{color:#e2cdff;background:linear-gradient(90deg,#805ce438,#4b60e819)}
.bm-rail-icon{width:24px;display:inline-flex;align-items:center;justify-content:center;flex:none}
.bm-rail-icon .bm-icon{display:block;width:21px;height:21px}
.bm-rail-bottom{margin-top:auto;font-size:.69rem;color:#7da3ba;padding:13px 10px;border-top:1px solid #ffffff1d}
.bm-drawer-navigation{display:grid;gap:5px;padding:12px 9px;min-width:0;max-width:100%;overflow-y:auto}
.bm-drawer-navigation .bm-primary-links{gap:4px;padding:0}
.bm-drawer-navigation .bm-rail-link{font-size:.92rem;min-height:46px;color:var(--color-text,#fff)}
.bm-drawer-navigation .bm-rail-link.is-active{background:#416cbd24;color:var(--color-primary,#65d8bd)}
.site-menu .bm-drawer-navigation ~ .nav-pill{display:none!important}
@media(min-width:1190px){.bm-has-unified-rail{padding-left:232px}.bm-unified-rail{display:flex}.bm-has-unified-rail .site-header{width:100%;max-width:100%}.bm-has-unified-rail .site-header .brand{display:none!important}.bm-has-unified-rail .site-header .nav-pill{display:none!important}.bm-has-unified-rail .site-header .wrap{gap:12px}.bm-has-unified-rail .site-header .site-menu{max-width:100%}.bm-has-unified-rail .bm-drawer-navigation{display:none}}
@media(max-width:1189px){.bm-unified-rail{display:none!important}.bm-has-unified-rail{padding-left:0}}
@media(max-width:960px){.bm-drawer-navigation{max-height:calc(100dvh - 200px);overflow:auto}}
`;
document.head.appendChild(css);
function boot(){install();}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",boot,{once:true});else boot();
