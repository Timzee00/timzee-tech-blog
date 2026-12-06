# Scale-readiness checkpoint — 100,000 registered users

**October 13, 2026. Status: source improvements committed; capacity NOT certified.** The target is 100,000 registered accounts, not 100,000 concurrent realtime users. Performance depends on daily active users, concurrent connections, posts, media, traffic and provider limits.

## Implemented in draft PR #4

1. Direct-message list: read only the latest message per thread, never all chat history. `assets/js/chat-previews.mjs` batches at 64 via an optional SECURITY INVOKER database function. Until it is installed, fallback is exactly one indexed top-one query per thread, with at most five simultaneous queries. Regression tests check duplicate IDs, query batching, fallback and access denials.
2. Full-screen video comments: server pages of 40, `Load more comments`, retryable failures and protection against stale replies if the user changes or closes the video drawer. The UI does not download all comments for a popular video. Offset pagination needs keyset/cursor pagination for very deep histories.
3. Video view count: removed unsafe browser read-then-write of `view_count`. Existing RLS permits only video owners to update their rows, so ordinary viewers' direct updates were blocked and concurrent updates could lose counts. A server RPC is proposed to count at most one authenticated view per user/video/UTC day via an atomic update; it is NOT yet migrated. The client does not bypass RLS if the RPC is missing. Anonymous view attribution needs a separately rate-limited server design.
4. Added a capped read-only staging probe (`scripts/staging-load-probe.mjs`) that refuses the production domain, limits request concurrency to 20 and sample count to 400, and reports errors, throughput and latency percentiles. The probe has NOT been run against a live host.

## Existing data and query findings

- The production DB is small (approximately 88 direct messages, 20 notifications, 1 post and 1 marketplace item by Postgres statistics). This cannot substantiate 100k-user capacity.
- The DB already has `(thread_id, created_at DESC)` on direct messages and indexes for notification owner/read status and marketplace full-text search.
- Post listing queries have no ordinary `posts.created_at DESC` index; video comments have a `video_id` index but lack the compound `(video_id, created_at DESC, id DESC)` index. Benchmark with representative data before adding indexes because they cost extra space and writes.
- The homepage now shows 24 articles per page, filters future scheduled posts before pagination, renders posts without waiting for counts, and loads exact per-post like/comment summaries instead of downloading all reaction rows. The reviewed RLS-invoker RPC proposal is in docs/sql/review-only-post-engagement.sql, with bounded exact-count fallback for older databases. The SQL function is NOT deployed. Deep post pagination still uses OFFSET and should eventually become a created_at/id keyset cursor.
- Other scale risks remain: unbounded discussion-message reads and friendship/group memberships; N+1 reel like counts; realtime/billing ceilings; file size and egress; moderation queues; spam/rate limits; and archival.

## Review-only backend SQL

- `docs/sql/review-only-chat-preview-rpc.sql` proposes the RLS-preserving preview batching function; do not use SECURITY DEFINER there.
- `docs/sql/review-only-atomic-video-view.sql` proposes guarded SECURITY DEFINER view counting. Must confirm function ownership, authenticated execution only, no direct rights to event table, RLS, anti-fraud rules and same-day concurrent requests in staging.
- Neither proposal was applied to the live Supabase project. Convert reviewed SQL into proper migrations using the project's Supabase CLI workflow in an isolated environment.

## Safe acceptance sequence

1. Create a separate Supabase staging project with synthetic, non-sensitive users, role assignments, friendship graphs and large generated discussions and video comments. Current Netlify preview uses production Supabase and is NOT isolated.
2. On the exact branch SHA run `npm ci`, `npm run build`, `npm test`, and `npm run test:browser` locally/CI. Fix failures, test light/dark and mobile, multi-user auth, role boundaries and signed media.
3. Deploy a preview that connects ONLY to staging. After credit/billing approval, use `node scripts/staging-load-probe.mjs https://deploy-preview-N--timzee-tech-blog.netlify.app 10 100` for read-only low-volume smoke load. It is not a capacity certificate.
4. Test realistic logged-in journeys with k6/Locust and synthetic credentials: ramp 10, 50, 100, then 500 active users (only as your paid quotas allow). Monitor p50/p95/p99, error %, Supabase CPU/IO, connections, realtime subscriptions, storage egress and Netlify function invocation/cost; establish actual SLOs.
5. Optimize the worst SQL query plans and RLS overhead, enable paged/virtualized feeds, add rate limiting and background jobs, plan retention/archival, autoscaling and database backup/restore/rollback. Re-test after each change.

**Release gate:** no claim of 100k-user readiness until observed performance under representative synthetic traffic, reproducible tests, secured backend proposals, and operating-cost evidence are recorded. CI/build, preview deployment and load testing remain outstanding.

## Further review-only proposals

- docs/sql/review-only-scale-indexes.sql: posts chronological listing, video comment pages, discussion topic message order and approved-comment lookup indexes. Validate their value and write cost with staging EXPLAIN before creating any production indexes.
- Post engagement RPC is SECURITY INVOKER and grants access to anon/authenticated while retaining underlying RLS. Exact liked state uses indexed EXISTS with auth.uid(); it cannot be computed using user-supplied identity.
- Stage SQL in real migrations using the Supabase CLI only after confirming schema and security; no live SQL writes or policy changes were carried out.
- The new homepage only bounds article page size and article engagement queries. The remaining discussion-homepage full-table queries must be replaced by grouped, server-side summaries. Do not call the entire platform fully scalable yet.

## Immediate verification checkpoint

- In an isolated JavaScript exercise, the actual chat-preview module passed three checks (64-id RPC batches, five-in-flight legacy fallback, access-denial propagation).
- The actual engagement summary module passed three comparable mocked-data checks (exact totals, bounded exact-count fallback, access-denial propagation).
- The complete Node test suite, Playwright regressions, reproducible deployment build, Netlify preview and multi-user staging load tests have NOT run in this step. GitHub Actions billing was previously blocked.

## 6 December 2026 — chat relationship pagination

The chat startup path now reads a member's `chat_personal_views`, `friendships`, and `chat_members` relations in stable keyset pages of 500 rows. The Communities page now uses the same shared helper to fetch all `community_members` rows for the signed-in member, replacing its former 200-membership cutoff. The cursor uses each relation's stable key (`thread_id` for personal views and memberships; `id` for friendships), rather than an ever-growing OFFSET. This prevents the client from silently seeing only the first PostgREST response page when a member exceeds the configured API row cap.

The reusable helper rejects backend errors, invalid/missing cursors, repeated cursors and an excessive page count. Unit coverage simulates 1,207 rows and verifies that every row is returned without overlap.

**Remaining limitation:** the chat screen still materializes relationship rows and distinct direct-message peer IDs into browser memory before rendering. Keyset paging solves response truncation and makes each request bounded; it does not yet provide lazy/incremental inbox loading for very large contact lists. A later UI pass should paginate or virtualize Friends, Archived and Groups rather than loading every relationship on startup.


## 6 December 2026 — direct-message partner discovery

The previous chat startup query scanned only the latest 250 direct messages and inferred the conversation list from those rows. That was not a safe completeness rule: users with many messages in a few conversations could lose older conversations from the inbox.

The draft branch now adds `get_my_direct_message_partners(p_before, p_limit)`, a stable, UUID-keyset-paged SQL function. It returns one peer UUID per visible direct conversation, not message bodies or history. It is explicitly **SECURITY INVOKER**, restricts execution to authenticated users, and relies on the caller's existing `direct_messages` SELECT grants and RLS. This intentionally preserves the per-user clear-chat visibility policy. The browser consumes it through the shared keyset helper with a maximum requested page size of 1,000 (the API may return smaller pages, which the helper handles).

The client migration and browser caller are paired in draft PR #25. **The migration has not been applied to staging or production.** Apply and verify it in a disposable staging project before deploying any browser build that calls the RPC. Do not point a preview at production to make the new call work.

The regression test checks the migration's invoker/grant/cursor contract and that chat startup no longer reads a latest-250 message sample. This is a source-level contract test, not a live Postgres/RLS integration test. Confirm behavior with two synthetic users in staging, including sender/recipient direction, blocked users, cleared conversations and more than one API page.

**Remaining limitation:** the inbox still loads the full set of peer IDs before rendering. This removes message-history scanning and caps each response, but true large-inbox scalability still needs lazy list pagination or virtualization in the UI.
