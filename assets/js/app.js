import {stripEditorialScaffolding} from "./public-editorial-content.mjs";
import { renderTrending } from "./trending-engine.js";
import { renderPopular as renderPopularRanking } from "./popularity-engine.js";
import { fetchPostEngagement } from "./post-engagement.mjs";
import { bindSearch } from "./search-input.js";
import { supabase as supabaseForEngagement, getCurrentUser, getCurrentUserWithRole, getDisplayName, getUserRole, signOut, hadOAuthCallback } from "./supabase.js";
import {
  fetchCategories,
  fetchPosts,
  fetchFeedPosts,
  fetchAds,
  searchPosts,
  fetchAnnualLeaderboard,
  fetchAnnualChampions,
  createContentRequest,
  togglePostLike,
  createPostShare,
  fetchSuggestedPeople,
  sendFriendRequestTo
} from "./data.js";
import { fetchSettings } from "./settings.js";
import { fetchThemeById, applyThemeVariables } from "./themes.js";
import {
  timeAgo,
  readingTime,
  clampText,
  escapeHTML,
  stripHTML,
  normalizeTags,
  deriveLevel,
  isSafeUrl,
  safeHttpUrl,
  extractErrorMessage,
  reportAppError
} from "./utils.js";
import { setupReveal } from "./reveal.js";
// Reader personalization is imported only for signed-in members.
import {verifiedAvatar,verifiedName} from "./verified-identity.mjs";
import { icon } from "./icons.js";
import { deliveryMediaUrl } from "./media-delivery.mjs";
import "./nav.js";

// The homepage is a curated discovery preview rather than an archive.
const POSTS_PAGE_SIZE = 9;
let homeFeedRequest = 0;
const state = {
  activeCategory: "all",
  searchTerm: "",
  categories: [],
  posts: [],
  feedCategory: "all",
  postsCursor: null,
  hasMorePosts: false,
  loadingMorePosts: false,
  filteredPosts: null,
  engagement: null,
  likeCounts: {},
  commentCounts: {},
  userLikes: new Set(),
  user: null,
  settings: null,
  ads: [],
  discussionTopics: [],
  discussionTopicsLoaded: false,
  activeTags: [],
  leaderboard: [],
  suggestedPeople: [],
  publicHandles: new Map()
};

function formatBrandName(name) {
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (parts.length < 2) return escapeHTML(parts.join(" "));
  const techIndex = parts.findIndex((part) => part.toLowerCase() === "tech");
  if (techIndex !== -1) {
    const highlighted = parts[techIndex];
    const before = parts.slice(0, techIndex).join(" ");
    const after = parts.slice(techIndex + 1).join(" ");
    return `${before ? `${escapeHTML(before)} ` : ""}<span>${escapeHTML(highlighted)}</span>${after ? ` ${escapeHTML(after)}` : ""}`;
  }
  const last = parts.pop();
  return `${escapeHTML(parts.join(" "))} <span>${escapeHTML(last)}</span>`;
}

function applyTheme(settings) {
  if (settings.themeAccent) {
    document.documentElement.style.setProperty("--accent", settings.themeAccent);
  }
  const siteName = document.getElementById("siteName");
  const siteTagline = document.getElementById("siteTagline");
  const heroTitle = document.getElementById("heroTitle");
  const heroIntro = document.getElementById("heroIntro");
  if (siteName) siteName.innerHTML = formatBrandName(settings.siteName);
  if (siteTagline) siteTagline.textContent = settings.tagline;
  if (heroTitle) heroTitle.textContent = settings.heroTitle;
  if (heroIntro) heroIntro.textContent = settings.heroIntro;
}

function showAdminLinks() {
  const actions = document.querySelector(".header-actions");
  if (!actions || !state.user) return;
  const ensureLink = (id, text, href, className) => {
    let link = document.getElementById(id);
    if (!link) {
      link = document.createElement("a");
      link.id = id;
      link.href = href;
      link.textContent = text;
      link.className = className;
      actions.appendChild(link);
    }
  };
  const role = getUserRole(state.user);
  if (role === "admin" || role === "super") {
    ensureLink("adminLink", "Admin Portal", "admin/login.html", "btn ghost");
  }
  if (role === "super") {
    ensureLink("superLink", "God Mode", "super/login.html", "btn");
  }
}

function syncCommunityJoinLinks(){
  const join=document.querySelector('.home-intro .cta a[href*="login.html?view=signup"]');
  const note=document.querySelector('.home-intro .intro-note');
  if(!join)return;
  if(state.user?.id){
    join.href="/discussion.html";
    join.textContent="Explore communities";
    if(note){note.href="/discussion.html";note.textContent="Welcome back · Find your people →";}
  }else{
    join.href="/login.html?view=signup&next="+encodeURIComponent("/discussion.html");
    join.textContent="Join the community";
    if(note){note.href=join.href;note.textContent="Find your people. Create an account →";}
  }
}
function renderAuthActions() {
  const actions = document.querySelector(".header-actions");
  if (!actions) return;
  let authWrap = document.getElementById("authActions");
  if (!authWrap) {
    authWrap = document.createElement("div");
    authWrap.id = "authActions";
    authWrap.className = "auth-actions";
    actions.appendChild(authWrap);
  }
  authWrap.innerHTML = "";
  if (state.user) {
    const label = document.createElement("span");
    label.className = "auth-meta";
    label.textContent = state.user.user_metadata?.username || "Member";
    const profile = document.createElement("a");
    profile.className = "btn ghost";
    profile.href = `profile.html?id=${encodeURIComponent(state.user.id)}`;
    profile.textContent = "Profile";
    // Notification bell/badge is owned exclusively by nav.js's
    // setupNotificationBadge(), which self-heals after this function
    // rebuilds #authActions — do not recreate it here.
    const chat = document.createElement("a");
    chat.className = "btn ghost";
    chat.href = "chat.html";
    chat.textContent = "Chat";
    const logout = document.createElement("button");
    logout.className = "btn ghost";
    logout.textContent = "Log Out";
    logout.addEventListener("click", async () => {
      await signOut();
      window.location.reload();
    });
    authWrap.appendChild(label);
    authWrap.appendChild(profile);
    authWrap.appendChild(chat);
    authWrap.appendChild(logout);
  } else {
    const login = document.createElement("a");
    login.className = "btn ghost";
    login.href = "login.html";
    login.textContent = "Log In";
    authWrap.appendChild(login);
  }
}

function renderNav(categories) {
  const nav = document.getElementById("categoryNav");
  if (!nav) return;
  nav.innerHTML = "";
  const allLink = document.createElement("a");
  allLink.href = "#latest";
  allLink.textContent = "All";
  allLink.dataset.category = "all";
  allLink.setAttribute("aria-current", "true");
  nav.appendChild(allLink);
  categories.forEach((cat) => {
    const link = document.createElement("a");
    link.href = "#latest";
    link.textContent = cat.name;
    link.dataset.category = cat.id;
    nav.appendChild(link);
  });
  nav.addEventListener("click", (event) => {
    const target = event.target.closest("a");
    if (!target) return;
    event.preventDefault();
    state.activeCategory = target.dataset.category || "all";
    nav.querySelectorAll("a").forEach(link => { if (link === target) link.setAttribute("aria-current", "true"); else link.removeAttribute("aria-current"); });
    refreshTrending(state.activeCategory);
    renderPopular();
    renderPopularTopics();
    if(state.searchTerm||state.activeTags.length)renderLists();
    else void loadHomeCategory(state.activeCategory);
    // Scroll to the latest section
    const latestSection = document.getElementById("latest");
    if (latestSection) {
      latestSection.scrollIntoView({ behavior: "smooth" });
    }
  });
}

function hydrateCounts() {
  // Merge so a slower initial request cannot erase stats for newly loaded posts.
  Object.assign(state.commentCounts, state.engagement?.commentCounts || {});
  Object.assign(state.likeCounts, state.engagement?.likeCounts || {});
  for (const id of state.engagement?.likedPostIds || []) state.userLikes.add(id);
}

function observeHomeWidget(selector, callback, rootMargin = "700px 0px") {
  const target = document.querySelector(selector);
  if (!target) return;
  let started = false;
  const run = () => {
    if (started) return;
    started = true;
    try {
      Promise.resolve(callback()).catch(error => console.warn(`Homepage widget failed (${selector}):`, error));
    } catch (error) {
      console.warn(`Homepage widget failed (${selector}):`, error);
    }
  };
  if (typeof IntersectionObserver === "function") {
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer.disconnect();
      run();
    }, { rootMargin, threshold: 0 });
    observer.observe(target);
  } else if (typeof window.requestIdleCallback === "function") {
    window.requestIdleCallback(run, { timeout: 2500 });
  } else {
    window.setTimeout(run, 1200);
  }
}

function showLoadingPlaceholders() {
  const placeholders = [
    { id: "trendingList", message: "Loading trending posts..." },
    { id: "popularTrack", message: "Preparing popular posts..." },
    { id: "popularTopicsTrack", message: "Gathering discussions..." },
    { id: "categoryGrid", message: "Loading forum boards..." },
    { id: "latestPosts", message: "Loading latest posts..." },
    { id: "leaderboardList", message: "Updating leaderboard..." }
  ];
  placeholders.forEach(({ id, message }) => {
    const element = document.getElementById(id);
    if (element && !element.querySelector(".feed-skeleton")) {
      element.innerHTML = `<div class="callout">${escapeHTML(message)}</div>`;
    }
  });
}

function fallbackFilterPosts(posts, query = "", tags = []) {
  const search = (query || "").toLowerCase().trim();
  const activeTags = (tags || []).map((tag) => tag.toLowerCase());
  return posts.filter((post) => {
    const postTags = normalizeTags(post.tags);
    const matchesTags = !activeTags.length || activeTags.every((tag) => postTags.includes(tag));
    const matchesQuery =
      !search ||
      [post.title, stripHTML(stripEditorialScaffolding(post.feed_excerpt || post.content || "")), post.summary, postTags.join(" ")].some((text) =>
        (text || "").toLowerCase().includes(search)
      );
    return matchesTags && matchesQuery;
  });
}

async function hydratePublicHandles(rows) {
  const ids=[...new Set((rows||[]).map(row=>row.author_id).filter(Boolean))]
    .filter(id=>!state.publicHandles.has(id)).slice(0,160);
  for(let i=0;i<ids.length;i+=80){
    const batch=ids.slice(i,i+80);
    const {data,error}=await supabaseForEngagement.from("public_profiles")
      .select("id,username").in("id",batch);
    if(error){console.warn("Creator usernames unavailable",error.message);return;}
    const found=new Map((data||[]).map(profile=>[profile.id,profile.username]));
    for(const id of batch)state.publicHandles.set(id,found.get(id)||"Member");
  }
}
function buildPostCard(post, compact = false) {
  const category = state.categories.find((cat) => cat.id === post.category_id);
  const categoryName = category ? category.name : "General";
  // A dash means the exact counter has not loaded; never report a fabricated 0.
  const commentCount = Object.hasOwn(state.commentCounts, post.id) ? state.commentCounts[post.id] : "—";
  const likeCount = Object.hasOwn(state.likeCounts, post.id) ? state.likeCounts[post.id] : "—";
  const liked = state.userLikes.has(post.id);
  const tags = normalizeTags(post.tags)
    .slice(0, 3)
    .map((tag) => `<span class="tag">${escapeHTML(tag)}</span>`)
    .join("");
  const publishedAt = post.publish_at || post.created_at;
  const title = compact ? clampText(post.title || "", 60) : post.title || "";
  const excerptText = clampText(stripHTML(stripEditorialScaffolding(post.feed_excerpt || post.content || "")), 140);
  const excerpt=compact?"":`<div class="post-card-excerpt">${escapeHTML(excerptText)}</div>`;
  const imageSrc=post.cover&&isSafeUrl(post.cover)?escapeHTML(post.cover):"";
  const image=imageSrc?`<a class="post-card-cover" href="post.html?id=${post.id}" aria-label="Read ${escapeHTML(title)}"><img src="${imageSrc}" alt="" width="190" height="134" loading="lazy" decoding="async"></a>`:"";
  const pin = post.pinned ? `<span class="chip">Pinned</span>` : "";
  const authorName = post.author_id ? (state.publicHandles.get(post.author_id) || "Member") : "Blipmood";
  const initial = authorName.trim().charAt(0).toUpperCase() || "T";

  return `
    <article class="post-card" data-reveal>
      <div class="post-card-header">
        <span class="post-card-avatar" aria-hidden="true">${escapeHTML(initial)}</span>
        <div class="post-card-byline">
          <span class="post-card-author">${escapeHTML(authorName)}</span>
          <span class="post-card-subline">${escapeHTML(categoryName)} · ${timeAgo(publishedAt)}</span>
        </div>
        ${pin}
      </div>
      <div class="post-card-story"><div class="post-card-story-copy">
        <a href="post.html?id=${post.id}"><h3>${escapeHTML(title)}</h3></a>
        ${excerpt}
      </div>${image}</div>
      <div class="tag-list">${tags}</div>
      <div class="post-icon-row">
        <button class="post-icon-btn${liked ? " active" : ""}" data-action="like" data-id="${post.id}" data-like-button="${post.id}" aria-label="${liked ? "Unlike" : "Like"} ${likeCount} likes" aria-pressed="${liked}">
          <span class="post-icon" aria-hidden="true">${icon("heart")}</span>
          <span data-like-count-inline="${post.id}">${likeCount}</span>
        </button>
        <a class="post-icon-btn" data-action="comment" href="post.html?id=${post.id}#comments" aria-label="${commentCount} comments">
          <span class="post-icon" aria-hidden="true">${icon("comment")}</span>${commentCount}
        </a>
        <button class="post-icon-btn" data-action="share" data-id="${post.id}" aria-label="Share">
          <span class="post-icon" aria-hidden="true">${icon("share")}</span>Share
        </button>
        <span class="post-icon-btn post-icon-views" aria-label="${post.views || 0} views">
          <span class="post-icon" aria-hidden="true">${icon("eye")}</span>${post.views || 0}
        </span>
      </div>
    </article>
  `;
}

const deferredRankings = { trendingVisible: false, trendingCategory: "all", popularVisible: false, popularCategory: "all" };
function refreshTrending(categoryId = state.activeCategory) {
  deferredRankings.trendingCategory = categoryId;
  if (deferredRankings.trendingVisible) void renderTrending(categoryId);
}
function renderPopular(categoryId = state.activeCategory) {
  deferredRankings.popularCategory = categoryId;
  if (deferredRankings.popularVisible) void renderPopularRanking(categoryId).then(setupPopularNav);
}
function activateTrendingRanking() {
  if (deferredRankings.trendingVisible) return;
  deferredRankings.trendingVisible = true;
  void renderTrending(deferredRankings.trendingCategory);
}
function activatePopularRanking() {
  if (deferredRankings.popularVisible) return;
  deferredRankings.popularVisible = true;
  void renderPopularRanking(deferredRankings.popularCategory).then(setupPopularNav);
}

function renderPopularTopics() {
  const track = document.getElementById("popularTopicsTrack");
  if (!track || !state.discussionTopicsLoaded) return;
  if (!state.discussionTopics.length) {
    track.innerHTML = "<div class=\"callout\">No discussions yet — start the first one.</div>";
    return;
  }

  // The database returns a bounded, sorted list with true reply totals.
  // Downloading every discussion message just to count replies is O(all replies)
  // and would collapse when the forum reaches millions of messages.
  const topTopics = state.discussionTopics.slice(0,5);
  track.innerHTML = topTopics
    .map((topic) => {
      const count = Math.max(0, Number(topic.reply_count) || 0);
      const mediaUrl = topic.media_url && isSafeUrl(topic.media_url) ? escapeHTML(deliveryMediaUrl(topic.media_url)) : "";
      const media =
        topic.media_type === "video" && mediaUrl
          ? `<span class="topic-video-link" aria-label="Open video discussion"><span aria-hidden="true">▶</span> Video discussion · Open to watch</span>`
          : mediaUrl
            ? `<img src="${mediaUrl}" loading="lazy" decoding="async" alt="${escapeHTML(topic.title || "Topic cover")}">`
            : "";
      return `
        <article class="popular-card topic-card" data-reveal>
          <a class="popular-media" aria-label="${escapeHTML(topic.title || 'Open discussion')}" href="discussion.html?topic=${topic.id}">
            ${media}
          </a>
          <div class="popular-body">
            <div class="popular-meta">
              <span>${count} replies</span>
              <span>${escapeHTML(state.publicHandles.get(topic.author_id) || "Member")}</span>
              <span>${timeAgo(topic.created_at)}</span>
            </div>
            <a href="discussion.html?topic=${topic.id}">
              <h3>${escapeHTML(topic.title || "")}</h3>
            </a>
            <div class="popular-summary">${escapeHTML(clampText(topic.description || "", 140))}</div>
          </div>
        </article>
      `;
    })
    .join("");

  setupReveal(track);
  setupTopicNav();
}

function renderCategories() {
  const grid = document.getElementById("categoryGrid");
  if (!grid) return;
  if (!state.categories.length) {
    grid.innerHTML = "<div class=\"callout\">No categories yet — add the first board.</div>";
    return;
  }
  grid.innerHTML = state.categories
    .map((cat) => {
      return `
        <a class="category-card" href="#latest" data-category="${escapeHTML(cat.id)}" data-reveal>
          <h3>${escapeHTML(cat.name)}</h3>
          <div>${escapeHTML(cat.description || "")}</div>
          <div class="category-meta"><span>See the latest</span><span>Browse posts →</span></div>
        </a>
      `;
    })
    .join("");
  grid.querySelectorAll("[data-category]").forEach(link => link.addEventListener("click", event => {
    event.preventDefault();
    document.querySelector(`#categoryNav [data-category="${CSS.escape(link.dataset.category)}"]`)?.click();
  }));
  setupReveal(grid);
}

function renderLists() {
  const latestTarget = document.getElementById("latestPosts");
  if (!latestTarget) return;

  const sourcePosts = state.filteredPosts || state.posts;
  // Keep fresh posts ahead of old pinned items on the discovery homepage.
  const filtered=sourcePosts
    .filter(post=>state.activeCategory==="all"||post.category_id===state.activeCategory)
    .sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at));

  latestTarget.setAttribute("aria-busy", "false");
  latestTarget.innerHTML = filtered.map((post) => buildPostCard(post, false)).join("");
  if (!filtered.length) {
    if (state.searchTerm || state.activeTags.length) {
      latestTarget.innerHTML = `
        <div class="callout">
          No results yet. Be the first to post about "${escapeHTML(state.searchTerm || state.activeTags.join(", "))}".
          <div style="margin-top:10px;">
            <button class="btn ghost" id="requestContentBtn" type="button">Request this topic</button>
          </div>
        </div>
      `;
      const requestBtn = document.getElementById("requestContentBtn");
      if (requestBtn) {
        requestBtn.addEventListener("click", handleContentRequest);
      }
    } else {
      latestTarget.innerHTML = "<div class=\"callout\">No posts yet — be the first to post.</div>";
    }
  }
  setupReveal(latestTarget);
  const loadMoreBtn = document.getElementById("loadMorePostsBtn");
  if (loadMoreBtn) loadMoreBtn.hidden = !state.hasMorePosts || Boolean(state.filteredPosts);
}

async function loadHomeCategory(category="all"){
  const request=++homeFeedRequest;
  const categoryId=category==="all"?null:category;
  const latest=document.getElementById("latestPosts");
  const status=document.getElementById("loadMorePostsStatus");
  const button=document.getElementById("loadMorePostsBtn");
  if(latest)latest.innerHTML='<div class="callout" role="status">Finding the latest posts in this category…</div>';
  if(button)button.hidden=true;
  if(status)status.textContent="";
  try{
    const page=await fetchFeedPosts({limit:POSTS_PAGE_SIZE,categoryId});
    if(request!==homeFeedRequest||category!==state.activeCategory)return;
    state.posts=page.items;state.feedCategory=category;state.postsCursor=page.nextCursor;state.hasMorePosts=page.hasMore;
    state.loadingMorePosts=false;state.filteredPosts=null;
    renderTagFilters();renderCategories();renderLists();
    void hydratePublicHandles(page.items).then(()=>{if(request===homeFeedRequest)renderLists()})
      .catch(error=>console.warn("Category usernames unavailable:",error));
    if(page.items.length){
      void fetchPostEngagement(supabaseForEngagement,page.items.map(post=>post.id),state.user?.id)
        .then(engagement=>{
          if(request!==homeFeedRequest)return;
          Object.assign(state.likeCounts,engagement.likeCounts);
          Object.assign(state.commentCounts,engagement.commentCounts);
          for(const id of engagement.likedPostIds||[])state.userLikes.add(id);
          renderLists();
        }).catch(error=>console.warn("Category engagement unavailable:",error));
    }
  }catch(error){
    if(request!==homeFeedRequest)return;
    state.hasMorePosts=false;
    if(latest)latest.innerHTML='<div class="callout" role="alert">Could not load this category. Choose a category to retry.</div>';
    if(status)status.textContent="Category loading failed.";
    console.warn("Homepage category failed:",error);
  }
}

async function loadMoreHomePosts() {
  const button = document.getElementById("loadMorePostsBtn");
  const status = document.getElementById("loadMorePostsStatus");
  if (state.loadingMorePosts || !state.hasMorePosts) return;
  const request=homeFeedRequest;
  const categoryId=state.activeCategory==="all"?null:state.activeCategory;
  state.loadingMorePosts = true;
  if (button) { button.disabled = true; button.textContent = "Loading more posts…"; }
  if (status) status.textContent = "";
  try {
    const page = await fetchFeedPosts({ limit: POSTS_PAGE_SIZE, cursor: state.postsCursor, categoryId });
    if(request!==homeFeedRequest)return;
    // A stable (created_at,id) cursor avoids increasingly costly OFFSET scans.
    state.postsCursor = page.nextCursor;
    state.hasMorePosts = page.hasMore;
    const seen = new Set(state.posts.map(post => post.id));
    const newlyVisible = [];
    for (const post of page.items) if (!seen.has(post.id)) { state.posts.push(post); seen.add(post.id); newlyVisible.push(post.id); }
    renderTagFilters();
    renderCategories();
    renderLists();
    void hydratePublicHandles(page.items).then(()=>renderLists())
      .catch(error=>console.warn("Post usernames unavailable",error));
    if (newlyVisible.length) {
      // More articles appear immediately; exact counts resolve independently.
      void fetchPostEngagement(supabaseForEngagement, newlyVisible, state.user?.id)
        .then(engagement => {
          if(request!==homeFeedRequest)return;
          Object.assign(state.likeCounts, engagement.likeCounts);
          Object.assign(state.commentCounts, engagement.commentCounts);
          for (const id of engagement.likedPostIds) state.userLikes.add(id);
          renderLists();
        }).catch(error => {
          console.warn("Post engagement could not be refreshed:", error);
          if (status) status.textContent = "Posts loaded, but reaction counts may be temporarily unavailable.";
        });
    }
  } catch (error) {
    if(request===homeFeedRequest&&status) status.textContent = "Could not load more posts. Please retry.";
    console.warn("Additional posts failed:", error);
  } finally {
    state.loadingMorePosts = false;
    if (button) { button.disabled = false; button.textContent = "Show 9 more"; }
  }
}

function updateLikeDisplays(postId) {
  const likeCount = state.likeCounts[postId] || 0;
  const liked = state.userLikes.has(postId);
  document.querySelectorAll(`[data-like-count="${postId}"]`).forEach((el) => {
    el.textContent = `${likeCount} likes`;
  });
  document.querySelectorAll(`[data-like-count-inline="${postId}"]`).forEach((el) => {
    el.textContent = likeCount;
  });
  document.querySelectorAll(`[data-like-button="${postId}"]`).forEach((btn) => {
    btn.classList.toggle("active", liked);
    btn.setAttribute("aria-pressed", String(liked));
    btn.setAttribute("aria-label", `${liked ? "Unlike" : "Like"} ${likeCount} likes`);
  });
  document.querySelectorAll(`[data-like-label="${postId}"]`).forEach((el) => {
    el.textContent = liked ? "Liked" : "Like";
  });
}

function requireAuthForAction(action) {
  if (state.user) return true;
  window.appUI.toast(`Please log in to ${action} posts.`);
  const next = encodeURIComponent(window.location.pathname + window.location.search);
  window.location.href = `login.html?next=${next}`;
  return false;
}

function buildShareUrl(postId) {
  const origin = window.location.origin === "null" ? "" : window.location.origin;
  const basePath = window.location.pathname.replace(/[^/]*$/, "");
  const path = `${basePath}post.html?id=${postId}`;
  return origin ? `${origin}${path}` : `post.html?id=${postId}`;
}

async function recordShare(postId, channel) {
  if (!state.user) return;
  await createPostShare({
    id: crypto.randomUUID(),
    post_id: postId,
    user_id: state.user.id,
    channel,
    created_at: new Date().toISOString()
  });
}

function setupPostActionButtons() {
  if (setupPostActionButtons.ready) return;
  document.addEventListener("click", async (event) => {
    const button = event.target.closest(".post-action-btn, .post-icon-btn");
    if (!button) return;
    const action = button.dataset.action;
    const postId = button.dataset.id;
    if (!action || !postId) return;
    if (action === "comment") return;

    if (action === "like") {
      if (!requireAuthForAction("like")) return;
      const result = await togglePostLike(postId, state.user.id);
      if (result.liked) {
        state.userLikes.add(postId);
        state.likeCounts[postId] = (state.likeCounts[postId] || 0) + 1;
      } else {
        state.userLikes.delete(postId);
        state.likeCounts[postId] = Math.max(0, (state.likeCounts[postId] || 1) - 1);
      }
      updateLikeDisplays(postId);
      return;
    }

    if (action === "share") {
      if (!requireAuthForAction("share")) return;
      const post = state.posts.find((item) => item.id === postId);
      const shareUrl = buildShareUrl(postId);
      if (navigator.share) {
        try {
          await navigator.share({
            title: post?.title || "Blipmood",
            text: "Check this out",
            url: shareUrl
          });
          await recordShare(postId, "share");
        } catch (error) {
          console.warn("Share canceled", error);
        }
      } else {
        try {
          await navigator.clipboard.writeText(shareUrl);
          await recordShare(postId, "copy");
          const label = button.textContent;
          button.textContent = "Copied";
          setTimeout(() => {
            button.textContent = label;
          }, 1500);
        } catch (error) {
          await window.appUI.prompt("Copy this link:", shareUrl);
        }
      }
    }
  });
  setupPostActionButtons.ready = true;
}

function setupPopularNav() {
  const track = document.getElementById("popularTrack");
  const prevBtn = document.getElementById("popularPrev");
  const nextBtn = document.getElementById("popularNext");
  if (!track || !prevBtn || !nextBtn) return;

  const updateState = () => {
    const maxScroll = track.scrollWidth - track.clientWidth;
    const hasOverflow = maxScroll > 4;
    prevBtn.style.display = hasOverflow ? "inline-flex" : "none";
    nextBtn.style.display = hasOverflow ? "inline-flex" : "none";
    prevBtn.disabled = track.scrollLeft <= 2;
    nextBtn.disabled = track.scrollLeft >= maxScroll - 2;
  };

  if (!track.dataset.navReady) {
    prevBtn.addEventListener("click", () => {
      track.scrollBy({ left: -track.clientWidth * 0.85, behavior: "smooth" });
    });
    nextBtn.addEventListener("click", () => {
      track.scrollBy({ left: track.clientWidth * 0.85, behavior: "smooth" });
    });
    track.addEventListener("scroll", updateState);
    window.addEventListener("resize", updateState);
    track.dataset.navReady = "true";
  }
  updateState();
}

function setupTopicNav() {
  const track = document.getElementById("popularTopicsTrack");
  const prevBtn = document.getElementById("topicPrev");
  const nextBtn = document.getElementById("topicNext");
  if (!track || !prevBtn || !nextBtn) return;

  const updateState = () => {
    const maxScroll = track.scrollWidth - track.clientWidth;
    const hasOverflow = maxScroll > 4;
    prevBtn.style.display = hasOverflow ? "inline-flex" : "none";
    nextBtn.style.display = hasOverflow ? "inline-flex" : "none";
    prevBtn.disabled = track.scrollLeft <= 2;
    nextBtn.disabled = track.scrollLeft >= maxScroll - 2;
  };

  if (!track.dataset.navReady) {
    prevBtn.addEventListener("click", () => {
      track.scrollBy({ left: -track.clientWidth * 0.85, behavior: "smooth" });
    });
    nextBtn.addEventListener("click", () => {
      track.scrollBy({ left: track.clientWidth * 0.85, behavior: "smooth" });
    });
    track.addEventListener("scroll", updateState);
    window.addEventListener("resize", updateState);
    track.dataset.navReady = "true";
  }
  updateState();
}

function setupSearch() {
  const input = document.getElementById("searchInput");
  if (!input) return;
  const run = bindSearch(input, value => { state.searchTerm = value.trim(); void performSearch(); });
  const incoming=new URLSearchParams(location.search).get("search");
  if(incoming){input.value=incoming.slice(0,160);state.searchTerm=input.value.trim();void performSearch();}

  document.getElementById("searchBtn")?.addEventListener("click", () => { run(); document.getElementById("latest")?.scrollIntoView({ behavior: "smooth" }); });
}

function collectTags(posts) {
  const tagSet = new Set();
  posts.forEach((post) => {
    normalizeTags(post.tags).forEach((tag) => tagSet.add(tag));
  });
  return Array.from(tagSet).sort((a, b) => a.localeCompare(b));
}

function renderTagFilters() {
  const select = document.getElementById("tagFilter");
  if (!select) return;
  const tags = collectTags(state.posts);
  select.innerHTML = `
    <option value="">All tags</option>
    ${tags.map((tag) => `<option value="${escapeHTML(tag)}">${escapeHTML(tag)}</option>`).join("")}
  `;
}

function setupTagFilters() {
  const select = document.getElementById("tagFilter");
  const clearBtn = document.getElementById("tagClearBtn");
  if (select) {
    select.addEventListener("change", () => {
      const value = select.value || "";
      state.activeTags = value ? [value] : [];
      performSearch();
    });
  }
  if (clearBtn) {
    clearBtn.addEventListener("click", () => {
      searchRequest++;
      state.activeTags = [];
      if (select) select.value = "";
      if (state.searchTerm) {
        const input = document.getElementById("searchInput");
        if (input) input.value = "";
        state.searchTerm = "";
      }
      state.filteredPosts = null;
      refreshTrending(state.activeCategory);
      renderPopular();
      renderPopularTopics();
      if(state.feedCategory!==state.activeCategory)void loadHomeCategory(state.activeCategory);
      else renderLists();
    });
  }
}

let searchRequest = 0;
async function performSearch() {
  const request = ++searchRequest;
  const query = state.searchTerm;
  const tags = [...state.activeTags];
  if (!state.searchTerm && !state.activeTags.length) {
    state.filteredPosts = null;
    if(state.feedCategory!==state.activeCategory)void loadHomeCategory(state.activeCategory);
    else renderLists();
    return;
  }

  const fallback = () => {
    state.filteredPosts = fallbackFilterPosts(state.posts, query, tags);
  };

  try {
    const results = await searchPosts({
      query,
      tags
    });

    if (request !== searchRequest || query !== state.searchTerm) return;
    if (results && Array.isArray(results)) {
      state.filteredPosts = results;
      if (!results.length) fallback();
    } else {
      fallback();
    }

    renderLists();
  } catch (error) {
    if (request !== searchRequest) return;
    console.error("Search error:", error);
    fallback();
    renderLists();
  }
}

async function handleContentRequest(event) {
  const button = event?.currentTarget;
  if (button?.disabled) return;
  const topic = (state.searchTerm || state.activeTags.join(", ")).trim();
  if (!topic) return;
  if (button) { button.disabled = true; button.textContent = "Sending request…"; }
  let completed = false;
  try {
    let email = "";
    if (!state.user) {
      email = await window.appUI.prompt("Enter your email so we can notify you (optional):") || "";
    }
    const payload = {
      id: crypto.randomUUID(),
      user_id: state.user?.id || null,
      user_email: state.user?.email || email.trim() || "",
      user_name: state.user ? getDisplayName(state.user) : "",
      query: topic.slice(0, 2000),
      status: "open",
      created_at: new Date().toISOString()
    };
    const result = await createContentRequest(payload);
    if (result.error) throw result.error;
    completed = true;
    window.appUI.toast("Request sent to the admins. Thanks!");
    if (button) button.textContent = "Topic requested ✓";
  } catch (error) {
    const message = /already received|duplicate/i.test(error?.message || "")
      ? "This topic was already requested. Thanks for suggesting it!"
      : error?.message || "Request failed. Please try again.";
    window.appUI.toast(message);
  } finally {
    if (button && !completed) { button.disabled = false; button.textContent = "Request this topic"; }
  }
}

function renderSuggestedPeople() {
  const section = document.getElementById("suggestedPeopleSection");
  const rail = document.getElementById("suggestedPeopleRail");
  if (!section || !rail) return;

  if (!state.user || !state.suggestedPeople.length) {
    section.style.display = "none";
    return;
  }
  section.style.display = "block";

  rail.innerHTML = state.suggestedPeople
    .map((profile) => {
      const name = profile.username || "Member";
      return `
        <div class="people-card" data-user-id="${escapeHTML(profile.id || "")}">
          <a class="people-card-avatar" href="profile.html?id=${encodeURIComponent(profile.id || "")}" aria-label="View ${escapeHTML(name)}'s profile">
            ${verifiedAvatar(profile.avatar_url,profile,{size:"md",alt:name+" avatar"})}
          </a>
          <div class="people-card-name">${verifiedName(name,profile,{compact:true})}</div>
          <button type="button" class="btn sm add-friend-btn" data-user-id="${escapeHTML(profile.id || "")}">Add Friend</button>
        </div>
      `;
    })
    .join("");

  rail.querySelectorAll(".add-friend-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const targetId = btn.dataset.userId;
      if (!targetId || !state.user) return;
      btn.disabled = true;
      btn.textContent = "Sending...";
      const result = await sendFriendRequestTo(state.user, targetId);
      if (result.error) {
        btn.disabled = false;
        btn.textContent = "Add Friend";
        reportAppError(result.error, "Friend request failed");
        return;
      }
      btn.textContent = "Requested";
      btn.classList.add("outline");
    });
  });
}

function renderLeaderboard() {
  const list = document.getElementById("leaderboardList");
  if (!list) return;
  if (!state.leaderboard.length) {
    list.innerHTML = "<div class=\"callout\">No member rankings yet.</div>";
    return;
  }
  list.innerHTML = state.leaderboard
    .map((profile) => {
      const name = profile.username || "Member";
      const defaultAvatar = "/assets/img/avatar-placeholder.svg";
      const avatar = safeHttpUrl(profile.avatar_url) || defaultAvatar;
      const points = profile.annual_score ?? 0;
      const level = profile.level || deriveLevel(profile.points || 0).label;
      return `
        <div class="leaderboard-item">
          <a href="profile.html?id=${encodeURIComponent(profile.id || '')}" aria-label="View profile"><img src="${escapeHTML(avatar)}" alt="member avatar" width="48" height="48" loading="lazy" decoding="async" fetchpriority="low"></a>
          <div>
            <div><strong>${verifiedName(name,profile,{compact:true})}</strong></div>
            <div class="leaderboard-meta">
              <span>${points} annual pts</span>
              <span>${escapeHTML(level)}</span>
            </div>
          </div>
        </div>
      `;
    })
    .join("");
}

function renderAnnualChampions(rows=[]){
 const host=document.getElementById("annualChampions");
 if(!host)return;
 if(!rows.length){host.innerHTML='<p class="leaderboard-history-empty">Past champions will appear here after the first annual awards.</p>';return;}
 host.innerHTML=rows.map(row=>'<div class="leaderboard-history-row"><span aria-hidden="true">'+
   (row.rank===1?'🏆':row.rank===2?'🥈':'🥉')+'</span><div><strong>'+
   escapeHTML(row.display_name||"Member")+'</strong><small>'+
   Number(row.year)+' · #'+Number(row.rank)+' · '+Number(row.score)+' points</small></div></div>').join("");
}
function isAdActive(ad) {
  if (!ad) return false;
  if (ad.status && ad.status !== "active") return false;
  const now = new Date();
  if (ad.starts_at && new Date(ad.starts_at) > now) return false;
  if (ad.ends_at && new Date(ad.ends_at) < now) return false;
  return true;
}

function buildAdCard(ad) {
  if (!ad) return "";
  const image = ad.image_url && isSafeUrl(ad.image_url) ? `<img src="${escapeHTML(ad.image_url)}" alt="${escapeHTML(ad.title || "Ad image")}" loading="lazy" decoding="async" fetchpriority="low">` : "";
  const safeLink = isSafeUrl(ad.link_url) ? escapeHTML(ad.link_url) : "#";
  return `
    <div class="ad-card">
      <div class="ad-label">Sponsored</div>
      ${image}
      <strong>${escapeHTML(ad.title || "")}</strong>
      <p>${escapeHTML(ad.body || "")}</p>
      <a class="btn ghost" href="${safeLink}" target="_blank" rel="noopener">Visit</a>
    </div>
  `;
}

function renderCustomAds(target, ads, limit = 1) {
  if (!target) return false;
  const activeAds = ads.filter(isAdActive).slice(0, limit);
  if (!activeAds.length) return false;
  target.hidden = false;
  target.innerHTML = activeAds.map((ad) => buildAdCard(ad)).join("");
  return true;
}

function renderAds(settings) {
  const homeTop = document.getElementById("homeTopAd");
  const homeSidebar = document.getElementById("homeSidebarAd");
  if (!homeTop || !homeSidebar) return;

  const homeTopAds = state.ads.filter(
    (ad) => ad.placement === "home_top" || ad.placement === "global"
  );
  const homeSidebarAds = state.ads.filter(
    (ad) => ad.placement === "home_sidebar" || ad.placement === "global"
  );

  const filledTop = renderCustomAds(homeTop, homeTopAds, 1);
  const filledSidebar = renderCustomAds(homeSidebar, homeSidebarAds, 1);

  const adSense = settings?.adSense || {};
  if (!adSense.enabled || !adSense.publisherId) return;

  const buildAd = (slotId) => {
    if (!slotId) return "";
    return `
      <ins class="adsbygoogle"
        style="display:block"
        data-ad-client="${adSense.publisherId}"
        data-ad-slot="${slotId}"
        data-ad-format="auto"
        data-full-width-responsive="true"></ins>
    `;
  };

  let usedAdsense = false;
  if (!filledTop) {
    homeTop.innerHTML = buildAd(adSense.slots?.homeTop);
    homeTop.hidden = !adSense.slots?.homeTop;
    usedAdsense = true;
  }
  if (!filledSidebar) {
    homeSidebar.innerHTML = buildAd(adSense.slots?.homeSidebar);
    homeSidebar.hidden = !adSense.slots?.homeSidebar;
    usedAdsense = true;
  }

  if (usedAdsense && !document.getElementById("adsbygoogle-script")) {
    const script = document.createElement("script");
    script.id = "adsbygoogle-script";
    script.async = true;
    script.src = "https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js";
    document.body.appendChild(script);
    script.onload = () => {
      try {
        (window.adsbygoogle = window.adsbygoogle || []).push({});
      } catch (error) {
        console.warn("Adsense init skipped", error);
      }
    };
  }
}

async function boot() {
  showLoadingPlaceholders();
  const softTimeout = (promise, fallback, label, ms = 2800) => {
    let timer;
    const timeout = new Promise(resolve => {
      timer = window.setTimeout(() => {
        console.warn("Homepage data timed out:", label);
        resolve(fallback);
      }, ms);
    });
    return Promise.race([Promise.resolve(promise), timeout])
      .catch(error => {
        console.warn("Homepage data failed:", label, error);
        return fallback;
      })
      .finally(() => window.clearTimeout(timer));
  };

  // Start independent requests together, before an authenticated session or
  // custom theme can delay showing public content. Public cards contain
  // short server-stored excerpts, never whole article bodies.
  // Guest reading must not collapse when an optional session or preference
  // lookup is temporarily unavailable. Recover independently from each.
  const identityPromise = Promise.resolve(getCurrentUserWithRole()).catch(error => {
    console.warn("Homepage identity unavailable:", error);
    return null;
  });
  const settingsPromise = Promise.resolve(fetchSettings()).catch(error => {
    console.warn("Homepage settings unavailable:", error);
    return {};
  });
  const categoriesPromise = softTimeout(fetchCategories(), [], "categories");
  const postsPromise = softTimeout(
    fetchFeedPosts({ limit: POSTS_PAGE_SIZE }),
    { items: [], nextCursor: null, hasMore: false },
    "posts"
  );
  // Defer secondary data until its widget approaches the viewport.
  // Each query remains bounded; guests do not request member recommendations.
  let adsPromise = null, boardsPromise = null, leaderboardPromise = null;
  let suggestionsPromise = null, suggestionsForUser = null;
  const loadAds = () => adsPromise || (adsPromise = softTimeout(
    fetchAds({ status: "active", limit: 8,
      columns: "id,title,body,image_url,link_url,placement,status,starts_at,ends_at" }),
    [], "ads"
  ));
  const loadBoards = () => boardsPromise || (boardsPromise = softTimeout(
    supabaseForEngagement.rpc("get_popular_discussion_topics", { limit_count: 5 })
      .then(async ({ data, error }) => {
        if (error) throw error;
        const ranked = (data || []).slice(0, 5);
        if (!ranked.length) return [];
        const media = await supabaseForEngagement.from("discussion_topics")
          .select("id,media_url,media_type,author_id")
          .in("id", ranked.map(topic => topic.id)).limit(5);
        if (media.error) return ranked;
        const byId = new Map((media.data || []).map(item => [item.id, item]));
        return ranked.map(topic => ({ ...topic, ...(byId.get(topic.id) || {}) }));
      }),
    [], "popular discussions"
  ));
  const loadLeaderboard = () => leaderboardPromise || (leaderboardPromise = softTimeout(
    fetchAnnualLeaderboard(5), [], "annual leaderboard"
  ));
  const loadSuggestions = userId => {
    if (!userId) return Promise.resolve([]);
    if (suggestionsForUser !== userId) {
      suggestionsForUser = userId;
      suggestionsPromise = softTimeout(fetchSuggestedPeople(userId, 8), [], "suggested people");
    }
    return suggestionsPromise || Promise.resolve([]);
  };

  // First meaningful content does not wait for sidebar widgets, identity,
  // advertisements or custom-theme lookups.
  // The first feed batch is the primary content. Do not make it wait for
  // category metadata: a slow secondary lookup must not hold the first paint.
  const feed = await postsPromise;
  state.posts = feed.items;
  state.feedCategory = "all";
  state.postsCursor = feed.nextCursor;
  state.hasMorePosts = feed.hasMore;
  renderLists();
  void hydratePublicHandles(state.posts).then(()=>renderLists())
    .catch(error=>console.warn("Post usernames unavailable",error));

  // Category navigation and cards hydrate independently after their own
  // response; the feed remains visible and usable while this request is pending.
  void categoriesPromise.then(categories => {
    state.categories = categories;
    renderNav(state.categories);
    renderCategories();
  });
  // Rankings, sidebar data and recommendations load only when approached.
  refreshTrending(state.activeCategory);
  renderPopular();
  observeHomeWidget("#trendingList", activateTrendingRanking, "500px 0px");
  observeHomeWidget("#popularTrack", activatePopularRanking, "700px 0px");
  observeHomeWidget("#popularTopicsTrack", async () => {
    state.discussionTopics = await loadBoards();
    state.discussionTopicsLoaded = true;
    renderPopularTopics();
    void hydratePublicHandles(state.discussionTopics).then(() => renderPopularTopics())
      .catch(error => console.warn("Discussion usernames unavailable", error));
  }, "850px 0px");
  observeHomeWidget("#leaderboardList", async () => {
    state.leaderboard = await loadLeaderboard();
    renderLeaderboard();
  }, "850px 0px");
  observeHomeWidget(".side-card", async () => {
    const [ads, settings] = await Promise.all([loadAds(), settingsPromise]);
    state.ads = ads;
    renderAds(settings || {});
  }, "650px 0px");
  observeHomeWidget("#popular", async () => {
    const user = state.user || await identityPromise;
    if (!user?.id) return;
    state.user = state.user || user;
    state.suggestedPeople = await loadSuggestions(user.id);
    renderSuggestedPeople();
  }, "1100px 0px");
  let championHistoryPromise = null;
  const championHistory = document.querySelector(".leaderboard-history");
  championHistory?.addEventListener("toggle", () => {
    if (!championHistory.open || championHistoryPromise) return;
    championHistoryPromise = softTimeout(fetchAnnualChampions(9), [], "champion archive");
    void championHistoryPromise.then(renderAnnualChampions);
  });
  renderTagFilters();
  setupTagFilters();
  setupSearch();
  setupPostActionButtons();
  setupReveal();
  document.getElementById("loadMorePostsBtn")?.addEventListener("click", () => void loadMoreHomePosts());

  // Engagement is optional: don't gate card rendering behind count RPCs.
  void fetchPostEngagement(supabaseForEngagement, state.posts.map(post => post.id))
    .then(engagement => {
      state.engagement = engagement;
      hydrateCounts();
      renderLists();
    }).catch(error => console.warn("Post engagement unavailable:", error));

  [state.user, state.settings] = await Promise.all([identityPromise, settingsPromise]);
  // Compatibility for older confirmation emails which redirect to the home
  // URL with a Supabase PKCE ?code= instead of the new confirmation page.
  // A normal home visit makes no additional onboarding query.
  if (hadOAuthCallback && state.user?.id) {
    const check=await supabaseForEngagement.from("member_onboarding")
      .select("completed_at").eq("user_id",state.user.id).maybeSingle();
    if (!check.error && !check.data?.completed_at) {
      window.location.replace("/welcome.html");
      return;
    }
    if (check.error) console.warn("Email callback onboarding check unavailable",check.error.code||"unknown");
  }
  applyTheme(state.settings);
  if (state.settings.themeId) {
    void fetchThemeById(state.settings.themeId)
      .then(theme => { if (theme) applyThemeVariables(theme); })
      .catch(error => console.warn("Theme unavailable:", error));
  }
  renderAuthActions();
  syncCommunityJoinLinks();
  showAdminLinks();
  if(state.user?.id){
    // Personalized reader modules use the resolved category data without
    // delaying the public feed or the rest of the shared page shell.
    void categoriesPromise.then(() =>
      import("./reader-home.mjs").then(({mountReaderHome})=>
        mountReaderHome(state.user,{posts:state.posts,categories:state.categories})
      )
    ).catch(error=>console.warn("Reader home unavailable:",error));
  }

  // Secondary widgets are loaded by their one-shot observers.
}

function installImmediateCommunityJoin(){
  const link=document.querySelector('.home-intro .cta a[href*="login.html?view=signup"]');
  if(!link)return;
  link.addEventListener("click",async event=>{
    event.preventDefault();
    link.setAttribute("aria-busy","true");
    const label=link.textContent;
    link.textContent="Opening your community…";
    try{
      const identity=state.user?.id?state.user:await getCurrentUser();
      window.location.href=identity?.id?"/discussion.html":
        "/login.html?view=signup&next="+encodeURIComponent("/discussion.html");
    }catch(error){
      link.textContent=label;link.removeAttribute("aria-busy");
      window.location.href="/login.html?view=signup&next="+encodeURIComponent("/discussion.html");
    }
  });
}
installImmediateCommunityJoin();
boot().catch((error) => {
  reportAppError(error, "Homepage load failed");
  showLoadingPlaceholders();
  const message = extractErrorMessage(error, "Failed to load data.");
  const latest = document.getElementById("latestPosts");
  if (latest) {
    latest.setAttribute("aria-busy", "false");
    latest.innerHTML = `<div class="callout" role="alert">${escapeHTML(message)} <button class="btn ghost" type="button" onclick="location.reload()">Retry</button></div>`;
  }
});
