const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const read = p => fs.readFileSync(path.join(root, p), "utf8");

test("user URLs are strictly validated and escaped at XSS sinks", () => {
  const utils = read("assets/js/utils.js");
  assert.match(utils, /export function safeHttpUrl/);
  assert.match(utils, /parsed\.username \|\| parsed\.password/);
  assert.match(utils, /value\.startsWith\("\/\/"\)/);
  assert.match(read("assets/js/profile.js"), /escapeHTML\(safeUrl\)/);
  assert.match(read("assets/js/app.js"), /safeHttpUrl\(profile\.avatar_url\)/);
  assert.match(read("assets/js/app.js"), /escapeHTML\(avatar\)/);
});

test("authenticated functions require an active authoritative profile", () => {
  for (const file of ["chat-blip", "chat-media-sign", "forum-media-sign",
    "llm-proxy", "push-subscriptions", "story-private-media"]) {
    assert.match(read(`netlify/functions/${file}.js`), /getUserWithTrustedRole/, file);
  }
});

test("story migration enforces audience, expiry and active roles", () => {
  const sql = read("supabase/migrations/20261230010500_story_visibility_and_active_roles.sql");
  assert.match(sql, /s\.expires_at > now\(\)/);
  assert.match(sql, /s\.visibility = 'public'/);
  assert.match(sql, /f\.status = 'accepted'/);
  assert.match(sql, /actor\.account_status = 'active'/);
  assert.match(sql, /p\.account_status = 'active'/);
  assert.match(sql, /s\.allow_public_comments/);
  assert.doesNotMatch(sql, /user_metadata/);
});

test("story migration drops legacy permissive policies by exact live name", () => {
  const sql = read("supabase/migrations/20261230010500_story_visibility_and_active_roles.sql");
  // Permissive policies are OR-ed: any survivor defeats the new checks.
  for (const [policy, table] of [
    ["story_likes_select_visible_story", "story_likes"],
    ["story_likes_insert_visible_story", "story_likes"],
    ["story_likes_insert", "story_likes"],
    ["story_comments_select", "story_comments"],
    ["story_comments_insert", "story_comments"],
    ["story_saves_insert", "story_saves"],
  ]) {
    assert.match(
      sql,
      new RegExp(`DROP POLICY IF EXISTS ${policy} ON public\\.${table};`),
      policy,
    );
    // Drops must precede the replacement CREATE POLICY for that table.
    assert.ok(
      sql.indexOf(`DROP POLICY IF EXISTS ${policy} `) <
        sql.indexOf(`CREATE POLICY`, sql.indexOf(`DROP POLICY IF EXISTS ${policy} `)),
      `${policy} dropped before replacements`,
    );
  }
  for (const table of ["story_likes", "story_saves", "story_comments"]) {
    assert.match(sql, new RegExp(`ALTER TABLE public\\.${table} ENABLE ROW LEVEL SECURITY;`));
  }
});

test("Pages previews bridge allowlisted Netlify functions; canonical stays Netlify", () => {
  const bridge = read("functions/[[path]].js");
  assert.match(bridge, /https:\/\/blipmood\.netlify\.app/);
  assert.match(bridge, /ALLOWED\.has/);
  assert.doesNotMatch(bridge, /automation-maintenance|push-worker|email-worker/);
  assert.match(read("index.html"), /rel="canonical" href="https:\/\/blipmood\.netlify\.app\/"/);
});

test("feed has static skeletons, noscript fallback and build minifies JS", () => {
  assert.match(read("index.html"), /feed-skeleton/);
  assert.match(read("index.html"), /<noscript>/);
  assert.match(read("scripts/build-site.mjs"), /minifyWhitespace: true/);
  assert.match(read("scripts/build-site.mjs"), /minifyIdentifiers: false/);
});
