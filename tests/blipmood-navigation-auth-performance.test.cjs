const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs");
const read=file=>fs.readFileSync(file,"utf8");
test("one custom Blipmood PNG per viewport, never a duplicate text wordmark",()=>{
 const menu=read("assets/js/blipmood-unified-menu.mjs");
 assert.match(menu,/bm-rail-brand.*data-bm-logo=/);
 assert.doesNotMatch(menu,/>✦ <span>Blipmood<\/span>/);
 assert.match(menu,/\.bm-has-unified-rail \.site-header \.brand\{display:none!important\}/);
 assert.match(menu,/@media\(max-width:1189px\)/);
 assert.match(read("assets/js/site-shell.js"),/ensureBlipmoodHeader/);
});
test("menu buttons have labels, one scroll surface and coordinated routes",()=>{
 const nav=read("assets/js/nav.js"),css=read("assets/css/navbar.css");
 assert.match(nav,/nav-action-label/);
 assert.match(nav,/Status updates/);assert.match(nav,/Messages/);
 assert.match(css,/\.site-menu \.bm-drawer-navigation\{display:block;overflow:visible!important;max-height:none!important/);
 assert.match(css,/\.site-menu \.header-actions \.icon-btn \.nav-action-label\{display:inline/);
 assert.match(read("assets/js/site-shell.js"),/Support/);
});
test("fullscreen Reels is isolated from the general navigation menu",()=>{
 const video=read("video.html"),menu=read("assets/js/blipmood-unified-menu.mjs");
 assert.doesNotMatch(video,/blipmood-unified-menu\.mjs/);
 assert.doesNotMatch(menu,/installReelMenu|bmReelMenuToggle|bm-reel-menu-panel/);
 assert.match(menu,/if\s*\(current\s*===\s*"video\.html"\)\s*return;/);
});
test("authenticated Join community is not redirected back to signup",()=>{
 const app=read("assets/js/app.js"),login=read("assets/js/user-auth.js");
 assert.match(app,/installImmediateCommunityJoin\(\)/);
 assert.match(app,/getCurrentUser\(\)/);
 assert.match(app,/identity\?\.id\?"\/discussion\.html"/);
 assert.match(app,/syncCommunityJoinLinks\(\)/);
 assert.match(login,/queryParams\.get\("view"\)==="signup"/);
 assert.match(login,/nextAfterMemberSetup\(user,nextUrl\)/);
});
test("profile CSS wins the cascade and layout fits narrow phones",()=>{
 const styles=read("assets/css/styles.css"),profile=read("assets/css/profile.css");
 assert.ok(styles.indexOf('@import url("profile.css")')>styles.indexOf('@import url("blipmood-brand.css")'));
 assert.match(profile,/\.profile-page \.profile-hero/);
 assert.match(profile,/@media\(max-width:390px\)/);
 assert.match(profile,/overflow-x:clip/);
});
test("welcome art and optional analytics are deferred off initial paint",()=>{
 const shell=read("assets/js/site-shell.js"),campaign=read("assets/js/blipmood-welcome.mjs");
 assert.doesNotMatch(shell,/^import "\.\/blipmood-welcome\.mjs";/m);
 assert.doesNotMatch(shell,/^import "\.\/visitor-analytics\.js";/m);
 assert.match(shell,/window\.setTimeout/);
 assert.match(shell,/import\("\.\/blipmood-welcome\.mjs"\)/);
 assert.match(campaign,/authActions a\[href\*=/);
 const analytics=read("assets/js/visitor-analytics.js");
 assert.match(analytics,/response\.status===503/);
});
test("curator writes are idempotent and do not generate 23505 duplicate errors",()=>{
 const scout=read("netlify/functions/scout-news.js");
 assert.match(scout,/\.upsert\(payload, \{onConflict:"url",ignoreDuplicates:true\}\)/);
 assert.match(scout,/\.maybeSingle\(\)/);
 assert.match(scout,/duplicates\+\+; continue/);
});

test("global navigation has five primary destinations and specialized areas remain discoverable",()=>{
 const menu=read("assets/js/blipmood-unified-menu.mjs");
 const discover=read("discover.html"),create=read("create.html");
 assert.match(menu,/\["home", "Home", "\/fyp\.html"\]/);
 assert.match(menu,/\["search", "Discover", "\/discover\.html"\]/);
 assert.match(menu,/\["plus", "Create", "\/create\.html"\]/);
 assert.match(menu,/\["chat", "Messages", "\/chat\.html"\]/);
 assert.match(menu,/\["profile", "Profile", "\/profile\.html"\]/);
 assert.equal((menu.match(/\["(?:home|search|plus|chat|profile)", "/g)||[]).length,5);
 for(const route of ["discussion.html","video.html","stories.html","spaces.html","marketplace.html","novels.html","my-tech.html","launches.html"]) assert.ok(discover.includes(route),route);
 for(const route of ["discussion.html","stories.html","videos.html","novels.html","marketplace.html","spaces.html","creator-studio.html"]) assert.ok(create.includes(route),route);
 assert.match(read("my-tech.html"),/<h1>Tech Brief<\/h1>/);
 assert.match(read("fyp.html"),/<title>Home — Blipmood<\/title>/);
});
test("community and chat secondary actions remain available through progressive disclosure",()=>{
 const discussion=read("discussion.html"),chat=read("chat.html"),css=read("assets/css/discussion-enhancements.css");
 assert.match(discussion,/<details class="forum-sidebar-tools">/);
 assert.match(discussion,/data-forum-nav="saved"/);
 assert.match(discussion,/id="forumInterestButton"/);
 assert.match(discussion,/href="spaces.html" class="forum-nav-item forum-spaces-link"/);
 assert.match(css,/\.forum-sidebar-tools>summary/);
 assert.match(chat,/data-tab="blocked" role="tab" aria-selected="false" hidden>Blocked/);
 assert.match(chat,/id="chatBlockedToggle"/);
});
test("profile content tabs are focused and personal management links are self-only",()=>{
 const html=read("profile.html"),js=read("assets/js/profile.js"),settings=read("settings.html"),profileCss=read("assets/css/profile.css"),discussionCss=read("assets/css/discussion-enhancements.css");
 assert.doesNotMatch(html,/<button data-tab="settings"/);
 assert.doesNotMatch(html,/<button data-tab="notifications"/);
 assert.match(html,/data-profile-private-link href="settings.html#account"/);
 assert.match(js,/link\.hidden = !isSelf/);
 assert.match(settings,/Rewards &amp; referrals/);
 assert.match(settings,/id="notifications"/);
 assert.match(settings,/profile.html\?tab=settings#security/);
 assert.match(profileCss,/\.profile-private-links/);
 assert.doesNotMatch(discussionCss,/\.profile-private-links/);
 assert.doesNotMatch(read("my-tech.html"),/discussion\.html\?mytech=1/);
});
