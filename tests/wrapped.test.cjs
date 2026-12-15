const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const html = fs.readFileSync(path.join(root, "wrapped.html"), "utf8");
const js = fs.readFileSync(path.join(root, "assets/js/wrapped.mjs"), "utf8");
const css = fs.readFileSync(path.join(root, "assets/css/wrapped.css"), "utf8");
const migration = fs.readFileSync(path.join(root, "supabase/migrations/20261215101137_blipmood_wrapped_foundation.sql"), "utf8");
const nav = fs.readFileSync(path.join(root, "assets/js/nav.js"), "utf8");
const aggregation = fs.readFileSync(path.join(root, "supabase/migrations/20261215101439_blipmood_wrapped_aggregation_hardening.sql"), "utf8");
const follows = fs.readFileSync(path.join(root, "supabase/migrations/20261215101540_blipmood_wrapped_follow_metrics.sql"), "utf8");
const insights = fs.readFileSync(path.join(root, "supabase/migrations/20261215101807_blipmood_wrapped_story_insights.sql"), "utf8");
const release = fs.readFileSync(path.join(root, "supabase/migrations/20261215101958_blipmood_wrapped_midnight_release.sql"), "utf8");

test("Wrapped stays out of search indexing and has an explicit December 2027 release", () => {
  assert.match(html, /noindex,nofollow/);
  assert.match(js, /WRAP_YEAR\+1\}-12-15T00:00:00\+01:00/);
  assert.match(html, /15 DECEMBER 2027/);
  assert.match(html, /wrappedLongestStreak/);
  assert.match(html, /wrappedPeakMonth/);
  assert.match(nav, /latestYear/);
  assert.match(js, /latestReleasedYear/);
  assert.match(nav, /2027-12-15T00:00:00\\+01:00/);
});

test("Wrapped story navigation is accessible and supports reduced motion", () => {
  assert.match(html, /aria-label="Previous slide"/);
  assert.match(html, /aria-label="Next slide"/);
  assert.match(js, /ArrowRight/);
  assert.match(js, /touchend/);
  assert.match(css, /prefers-reduced-motion:reduce/);
});

test("Wrapped data is served through an authenticated self-only RPC", () => {
  assert.match(migration, /auth\.uid\(\)/);
  assert.match(migration, /where user_id=v_user/);
  assert.match(migration, /grant execute on function public\.get_my_blipmood_wrapped\(integer\) to authenticated/i);
  assert.match(migration, /revoke all on private\.blipmood_yearly_wraps from public, anon, authenticated/i);
});

test("Year totals are summed across the entire year and interests are evidence-based", () => {
  assert.match(insights, /jsonb_object_agg\(m\.metric,m\.total\)/);
  assert.match(insights, /top_interests/);
  assert.ok(follows.includes("new.target_type='author'"));
  assert.match(insights, /longest_streak/);
  assert.match(insights, /most_active_month/);
  assert.match(release, /0 23 14 12/);
  assert.ok(follows.includes("new.target_type='author'"));
});

test("No private message or private-community content is captured", () => {
  assert.doesNotMatch(migration, /direct_messages|private_messages|community_memberships/i);
});
