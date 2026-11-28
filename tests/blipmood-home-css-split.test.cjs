const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs");
const read=p=>fs.readFileSync(p,"utf8");
const imports=s=>[...s.matchAll(/@import url\("([^"]+)"\);/g)].map(m=>m[1]);
test("homepage keeps essential Blipmood design, accessibility and feed styles",()=>{
 const full=imports(read("assets/css/styles.css"));
 const home=imports(read("assets/css/styles-home.css"));
 for(const essential of [
  "variables.css","base.css","navbar.css","buttons.css","forms.css","avatars.css",
  "content-pages.css","home.css","animations.css","utilities.css","responsive.css",
  "design-system.css","mobile-acceptance-fixes.css","viewport-guard.css",
  "verified-identity.css","reader-journey.css","feature-launches.css","blipmood-brand.css",
  "blipmood-home.css","blipmood-home-refresh.css","blipmood-neon-experience.css"
 ]){
  assert.ok(home.includes(essential),essential+" must remain on homepage");
 }
 const excluded=["chat.css","chat-context-menu.css","marketplace.css",
  "discussion.css","discussion-enhancements.css","novels.css","stories.css",
  "fyp.css","settings.css","profile.css"];
 for(const page of excluded){
  assert.ok(full.includes(page),"original site styles remain available: "+page);
  assert.ok(!home.includes(page),"homepage should not render "+page);
 }
 assert.ok(home.length<full.length,"homepage must import fewer styles");
 for(const text of ["html[data-reduce-motion","html[data-high-contrast"])
  assert.ok(read("assets/css/styles-home.css").includes(text),"accessibility styles preserved: "+text);
});
test("homepage-only CSS bundle is compiled, versioned and doesn't replace shared CSS on other pages",()=>{
 const build=read("scripts/build-site.mjs"),html=read("index.html");
 assert.match(build,/entryPoints: \[resolve\(root, "assets\/css\/styles\.css"\), resolve\(root, "assets\/css\/styles-home\.css"\), resolve\(root, "assets\/css\/admin\.css"\)\]/);
 assert.match(html,/href="assets\/css\/styles\.css"/);
 assert.match(build,/if \(file === resolve\(output,"index\.html"\)\) \{/);
 assert.match(build,/const fullCss='href="assets\/css\/styles\.css"'/);
 assert.match(build,/contents=contents\.replace\(fullCss,'href="assets\/css\/styles-home\.css"'\)/);
 assert.match(build,/const versioned = contents\.replace/);
});
test("guest homepage keeps reader personalization lazy and resolves category metadata only for signed-in members",()=>{
 const app=read("assets/js/app.js");
 assert.doesNotMatch(app,/^import \{mountReaderHome\} from "\.\/reader-home\.mjs";/m);
 assert.match(app,/if\(state\.user\?\.id\)\{\s*\/\/ Personalized reader modules/);
 assert.match(app,/void categoriesPromise\.then\(categories =>\s*import\("\.\/reader-home\.mjs"\)\.then\(\(\{mountReaderHome\}\)=>/);
 assert.match(app,/mountReaderHome\(state\.user,\{posts:state\.posts,categories\}\)/);
});
test("homepage feed renders before secondary category metadata resolves",()=>{
 const app=read("assets/js/app.js");
 assert.match(app,/const feed = await postsPromise/);
 assert.doesNotMatch(app,/const \[categories, feed\] = await Promise\.all\(\[categoriesPromise, postsPromise\]\)/);
 assert.match(app,/void categoriesPromise\.then\(categories => \{\s*state\.categories = categories;\s*renderNav\(state\.categories\);\s*renderCategories\(\);/);
});
test("homepage styles are bundled and unchanged assets keep stable cache keys",()=>{
 const build=read("scripts/build-site.mjs"),html=read("index.html"),home=imports(read("assets/css/styles-home.css"));
 for(const name of ["blipmood-home.css","blipmood-home-refresh.css","blipmood-neon-experience.css"])
  assert.ok(home.includes(name),name+" must be included in the homepage CSS bundle");
 assert.doesNotMatch(html,/href="assets\/css\/blipmood-(?:home|home-refresh|neon-experience)\.css"/);
 for(const marker of ["const javascriptVersion = await hashAssetGroup","const stylesheetVersion = await hashAssetGroup","vendorVersions.get(assetPath)","mediaVersions.get(assetPath)","optimizeHomeHero(contents,heroVersion)"])
  assert.ok(build.includes(marker),"Missing optimization contract: "+marker);
});
