# Blipmood Production Audit — 2026-12-30

Score: 58/100 overall. Broad real product, not yet big-company production.

## P0
1. Host mismatch: live Cloudflare Pages, code calls 28 /.netlify/functions/* with no Pages functions. Decide one host, port/proxy functions, retest signed-in live/AI/push/media.
2. Canonical/OG/sitemap point blipmood.netlify.app vs live pages.dev. Pick production domain, regenerate.
3. Gifts demo only: in-memory balance, no ledger/payment/broadcast. Fixed 2026-12-30: removed ₦ equivalence/50% earnings copy.
4. Feed blank without JS/Supabase, no skeletons. Add skeleton/empty/error retry.
5. Supabase: reconcile live schema/RLS/storage/auth advisors, migration ledger, backups/restore test, staging multi-user E2E. Browser GitHub login required (parent).
6. GitHub Actions billing locked; hosted CI gate cannot run.

## Performance
CSS 219-249KB, app JS unminified ~331KB, animated logo 284KB, gift chroma per-pixel. Minify/split/drop logo, pre-key gifts.

## Roadmap
Week1 host+functions+canonical+CI+skeletons+like RPC+mic muted.
Week2 staging Supabase RLS audit, backups, moderation queue, analytics, error monitoring.
Week3 performance budget A06, composer home, onboarding username.
Later gifts ledger/payment/realtime, live video, scale load test.

## Supabase live
Timzee tech Blog duvbcwwprkzzyzikmcol healthy Nano eu-north-1 RAM57%. 149 tables RLS all, 124 policies, 25 no-policy (deny-by-default, verify intended), 39 users, posts926 profiles40. 6 buckets, 2 public, media/chat any-type 50MB risk. No backups, no GitHub branching, free quota grace ended. Auth email confirm+Google, site blipmood.netlify.app (host mismatch).

## Fixes applied locally 2026-12-30 (preview branch, not production)
- Strict safeHttpUrl + escaped profile website, leaderboard avatar and rich-text links.
- Active authoritative profile required in chat/AI/private-media/push functions.
- Migration 20261230010500 ready for review: story likes/comments/saves inherit audience+expiry; has_role_secure uses active profiles.role only. NOT applied to live DB.
- Canonical host decision: blipmood.netlify.app remains canonical (Netlify Functions/OG/sitemap). Cloudflare Pages bridge functions/[[path]].js proxies allowlisted functions for pages.dev previews; scheduled/worker functions excluded.
- Static feed skeletons + noscript + retry; build minifies first-party JS whitespace/syntax (assets/js 1,825,684 -> dist 1,584,738 bytes incl. vendor).
- Tests: focused 25/25; build succeeded. Full npm run check reached group 7 and failed on updated-auth mocks (fixed after) plus a pre-existing mountReaderHome categories mismatch (fixed); full rerun still required before merge.
- Preview deploy blocked in shell: wrangler not authenticated. No production deploy, no DB migration applied.

## Apply/deploy attempt 2026-12-30 (Timzee approved)
- Full `npm run check` PASS (561 checks) after fixing 4 brittle/mocked tests; build PASS, dist 23MB, gift media + feed skeletons present.
- Migration hardened: BEGIN/COMMIT, idempotent, staff hierarchy preserved (super>owner/admin/moderator, admin>moderator).
- `npm test` all-files: 1053/1096 pass, 43 pre-existing failures unrelated to this diff (email/staff-messaging mocks etc.) — curated check gate is green.
- GitHub push of 25 changed text files to preview/live-gifts: approval card timed out, NOT performed. Remote main 725efe9, preview 8af8aca unchanged.
- DB migration NOT applied yet: needs Supabase SQL editor (browser, GitHub login) — snapshot current has_role_secure + story policies first, then run migration file, then verify pg_policies.
- Migration revised against live schema snapshot 2026-12-30: legacy permissive policies `story_likes_select_visible_story`, `story_likes_insert_visible_story`/`story_likes_insert`, `story_comments_select`, `story_comments_insert`, `story_saves_insert` are now dropped by exact name in the same transaction (permissive policies OR together, so any survivor would defeat the audience/expiry checks). Live data: profiles 29 (role super 2, user 18, null 9; account_status active), friendships accepted 9, `stories.allow_public_comments` exists. Null-role active profiles keep story access; staff checks require super/admin/moderator/owner. Auth users 39 vs profiles 29 — accounts without a profile row will be denied story interactions/staff checks until a profile exists; confirm those 10 are stale/test or backfill profiles before applying. Still NOT applied/deployed.
- Deploy NOT done: after push, merge preview->main (Pages auto-deploys timzee-tech-blog.pages.dev; Netlify canonical blipmood.netlify.app builds from main if unlocked/credits allow).
