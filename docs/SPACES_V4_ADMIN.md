# Spaces v4 — gifts, chat, covers and admin moderation

Migration: `supabase/migrations/20270101120000_spaces_v4_gifts_admin_moderation.sql`

This adds, in one idempotent transaction:

- Room fields: `cover_url`, `cover_emoji`, `gifts_enabled`, `chat_enabled`,
  `pinned_speaker_id`, `hidden`, plus a participant `muted` flag.
- Live gifts: `gift_catalogue` (9 seeded gifts with tiers, thumbnails and a
  per-gift host share), `qb_wallets`, `gift_events`, `qb_ledger`, a
  platform-wide gifts on/off setting, and the atomic `send_live_gift` RPC
  with quantity and idempotency.
- Room chat: `spaces_chat_messages` with participant-only RLS, a 500
  character limit, and a rate limit (5 messages per 10 seconds, 20 per
  minute per sender).
- Moderation: report `status`/`action`, `spaces_warnings`, `spaces_bans`
  (room ban, or platform ban when `room_id` is null), and a
  `spaces_moderation_actions` audit log, all driven by one admin RPC.
- A public-read `space-covers` storage bucket (5 MB, images only) where each
  user uploads into their own `<user-id>/` folder.
- Host RPCs to pin a speaker, make a speaker / move to listener, and update
  cover and gift/chat switches.

**It supersedes `20261226140500_live_gifts_prototype.sql`.** That prototype
was never applied to production. Do not run it after this migration: its old
4-argument `send_live_gift` would bypass the platform/room gift checks. If
the prototype was applied on some other database, this migration upgrades
its tables in place and drops that old function.

This migration is database-only. It does not wire the frontend: the current
gift UI in `assets/js/live-gifts.mjs` is still a local demo with a demo
balance until the Spaces page is connected to the RPCs below.

## Before you run it

1. **Take a backup first** (Supabase dashboard → Database → Backups, or your
   usual dump). The migration is one transaction and rolls back fully on any
   error, but a backup is still the right habit before schema changes.
2. Confirm the Spaces base schema is live. In the SQL editor:

   ```sql
   select to_regclass('public.spaces_rooms'),
          to_regclass('public.spaces_participants'),
          to_regclass('public.spaces_reports');
   ```

   All three must return a table name, not `null`. If any is `null`, apply
   the 20261023/20261027 Spaces migrations first; this file will refuse to
   run and tell you so.
3. Confirm you are an admin. Admin means role `admin` or `super` in any of:
   trusted `app_metadata`, `public.user_roles`, or the protected
   `public.profiles.role` (with `account_status = 'active'`). Check yours:

   ```sql
   select id, email, role, account_status from public.profiles
   where lower(coalesce(role, '')) in ('admin', 'super');
   select user_id, role from public.user_roles
   where lower(coalesce(role, '')) in ('admin', 'super');
   ```

   If your account is not listed, grant it in the SQL editor (replace the
   UUID with your auth user id from Authentication → Users):

   ```sql
   update public.profiles set role = 'super' where id = '<your-user-uuid>';
   ```

   `user_metadata` is never trusted for admin. If you use `app_metadata`
   instead, the user must sign out and back in before the new role appears
   in their token.

## Run it (exact steps)

1. Open the Supabase dashboard → **SQL Editor** → **New query**.
2. Paste the **whole** migration file, nothing added or removed.
3. Click **Run** once and wait for "Success. No rows returned".
4. Do not run the gifts prototype file afterwards (see above).
5. If it errors: nothing was applied (single transaction). Copy the exact
   error before changing anything; the most likely causes are a missing
   Spaces base table or a live schema difference worth reviewing first.

If you later use the Supabase CLI against this project, the file is already
in `supabase/migrations/`, so `supabase db push` would try to apply it
again. That is safe (it is idempotent), or you can mark it applied with
`supabase migration repair --status applied 20270101120000` after a
successful manual run.

### Re-running it

Safe. Re-running preserves: the platform gifts on/off setting, each seeded
gift's `active` flag and `host_share_bps`, all wallets/events/ledger rows,
bans, warnings, chat and reports. It resets the 9 seeded gifts' name, price,
video/thumb paths, tier and sort order to the values in the file, so if you
changed a seeded gift's price in the admin controls, re-running puts the
seed price back. Gifts you created yourself (other ids) are untouched.

## Verify it worked

```sql
-- New room/participant/report columns
select column_name from information_schema.columns
where table_schema = 'public' and table_name = 'spaces_rooms'
  and column_name in ('cover_url','cover_emoji','gifts_enabled',
                      'chat_enabled','pinned_speaker_id','hidden');
-- expect 6 rows

-- Seeded catalogue, in display order
select id, name, price_qb, tier, host_share_bps, sort_order, active
from public.gift_catalogue order by sort_order;
-- expect 9 rows: rose-dome 2, heart 5, crown 25, diamond 50, rocket 100,
-- coin-shower 200, rosa-nebula 1500, lion 5000, queen-universe 10000,
-- all host_share_bps 5000 and active true

-- Platform switch and cover bucket
select key, value from public.spaces_platform_settings;
-- expect gifts_enabled = true
select id, public from storage.buckets where id = 'space-covers';
-- expect one row, public = true

-- New tables exist and anon cannot call the money RPC
select to_regclass('public.spaces_chat_messages'),
       to_regclass('public.spaces_warnings'),
       to_regclass('public.spaces_bans'),
       to_regclass('public.spaces_moderation_actions');
select has_function_privilege('anon',
  'public.send_live_gift(uuid,uuid,text,text,integer)', 'execute');
-- expect false
```

Admin RPCs check `auth.uid()`, so calling them directly in the SQL editor
(running as `postgres`, no signed-in user) correctly fails with "Admin
permission required". To smoke-test as yourself without touching real data,
run this in the SQL editor with your UUID and read the result; it rolls
back:

```sql
begin;
set local role authenticated;
select set_config('request.jwt.claims',
  json_build_object('sub', '<your-user-uuid>', 'role', 'authenticated')::text,
  true);
select public.admin_spaces_set_gifts_enabled(true);
rollback;
```

Expect `true`. If you get "Admin permission required", your admin role is
not set up yet (see "Before you run it").

## Admin controls

All examples use the Supabase JS client while signed in as an admin.
Every admin RPC re-checks admin server-side; hiding buttons in the UI is
not the security boundary.

### Gifts on/off, catalogue, QB

```js
// Platform-wide switch (rooms also have their own gifts_enabled)
await supabase.rpc('admin_spaces_set_gifts_enabled', { p_enabled: false });

// Create or update a gift. host_share_bps: 5000 = host gets 50% of the
// total, 7000 = 70%, 0 = host gets nothing. Price is capped at 1e9 QB.
await supabase.rpc('admin_gift_upsert', {
  p_id: 'golden-mic', p_name: 'Golden Mic', p_price_qb: 750,
  p_video_path: 'assets/gifts/golden-mic.mp4',
  p_thumb_path: 'assets/gifts/thumbs/golden-mic.jpg',
  p_tier: 'luxury', p_host_share_bps: 6000, p_sort_order: 75, p_active: true,
});

// Pause / resume (history is kept; paused gifts vanish for non-admins)
await supabase.rpc('admin_gift_set_active', { p_id: 'lion', p_active: false });

// Delete only works for a gift that has never been sent; otherwise pause it.
await supabase.rpc('admin_gift_delete', { p_id: 'golden-mic' });

// Credit or debit spendable QB (negative amount debits, never below zero).
// A reason is required and is written to qb_ledger with your user id.
await supabase.rpc('admin_spaces_grant_qb', {
  p_user: '<user-uuid>', p_amount_qb: 1000, p_reason: 'Launch credit',
});
```

There is no QB purchase, top-up checkout or host payout flow yet. Balances
start at 0, so nobody can send a gift until an admin credits QB with
`admin_spaces_grant_qb`. Host earnings accumulate in
`qb_wallets.earned_qb`; paying them out is a future, separate flow.

Host share is calculated on the gift **total**:
`host_qb = floor(price_qb × quantity × host_share_bps / 10000)`, the rest
is `platform_qb`. Example: Crown ×2 = 50 QB at 5000 bps → host 25,
platform 25.

### Moderating reports and rooms

One RPC: `admin_spaces_moderate`. Pass a report id and the room/target are
taken from the report (`reported_id`), and the report is closed with the
action, reviewer, time and reason recorded. Or pass room/target directly.

```js
const { data } = await supabase.rpc('admin_spaces_moderate', {
  p_action: 'warn',               // see table below
  p_report: '<report-uuid>',      // optional
  p_room: '<room-uuid>',          // optional if p_report given
  p_target_user: '<user-uuid>',   // optional if report has reported_id
  p_reason: 'Repeated abuse in chat',
  p_duration_hours: 24,           // bans only; omit/null = permanent
});
// data: { ok, action, room_id, target_user_id, report_id,
//         warning_count, ban_id, expires_at }
```

| Action | Needs | Effect |
| --- | --- | --- |
| `warn` | target, reason (3+ chars) | Records a warning; returns the user's total `warning_count` (escalation). Room optional. |
| `mute` | room, target present, not host | Speaker → listener, `muted = true`: cannot speak, request the mic, or chat. Survives rejoining, including open-mic rooms. |
| `unmute` | room, target present | Clears the mute. |
| `remove` | room, target present, not host | Participant `removed`; cannot rejoin that room. |
| `ban_room` | room, target, reason | Active room ban (timed with `p_duration_hours`, else permanent), removes them now, blocks join/chat/gifts in that room. Works even if they are not present, and even on the host. |
| `ban_platform` | target, reason | Same, for every Space; removes them from all rooms now. |
| `unban_room` / `unban_platform` | target (+room) | Lifts the active ban and lets them rejoin (another active ban still blocks). |
| `end_room` | room | Ends the room now. |
| `hide_room` / `unhide_room` | room | Hidden rooms leave discovery and other people's reads and refuse **new** joiners; people already inside stay and can rejoin. Owner and admins can still see the room. |
| `dismiss_report` / `resolve_report` | report | Closes the report with no other action. |

Rules worth knowing:

- You cannot warn/mute/remove/ban yourself.
- `mute`/`remove` refuse the host; use `ban_room`, `hide_room` or
  `end_room` for a host problem.
- A host making someone a speaker clears an admin mute (host override).
  If that is a problem, `remove` or `ban_room` instead.
- Escalation is a count only. Nothing auto-bans at a warning threshold;
  the admin decides, using `warning_count` in the response and
  `spaces_warnings` history.
- Every call writes a `spaces_moderation_actions` audit row, including
  dismissals and unbans.
- Bans are enforced in `spaces_join`, chat insert and `send_live_gift`.
  They do not cut a LiveKit connection that is already publishing: the
  frontend/LiveKit side still needs to react to the participant change
  (for example by removing the participant or reissuing a listen-only
  token) for an instant audio cut.

Useful admin reads (RLS allows admins; reporters only see their own):

```sql
-- Open report queue, oldest first
select id, room_id, reporter_id, reported_id, reason, status, created_at
from public.spaces_reports where status = 'pending' order by created_at;

-- A user's warning/ban/action history
select * from public.spaces_warnings where user_id = '<user-uuid>'
order by created_at desc;
select * from public.spaces_bans where user_id = '<user-uuid>'
order by created_at desc;
select * from public.spaces_moderation_actions
where target_user_id = '<user-uuid>' order by created_at desc;
```

## Host controls

```js
// Pin a present speaker (p_user: null unpins)
await supabase.rpc('spaces_host_pin_speaker',
  { p_room: roomId, p_user: speakerId });

// Make a speaker, or move back to listener (also unpins them)
await supabase.rpc('spaces_host_set_participant_role',
  { p_room: roomId, p_user: userId, p_role: 'speaker' }); // or 'listener'

// Cover and switches. Omitted/null values keep the current setting.
await supabase.rpc('spaces_host_update_room', {
  p_room: roomId, p_cover_url: coverUrl, p_cover_emoji: '🎙️',
  p_gifts_enabled: true, p_chat_enabled: true,
});
await supabase.rpc('spaces_host_update_room',
  { p_room: roomId, p_clear_cover: true });
```

Cover upload: each user uploads into their own folder in the public
`space-covers` bucket, then saves the public URL on the room. `cover_url`
can also be set in the room insert at creation time; `hidden` and
`pinned_speaker_id` cannot (a trigger clears them for non-admins).

```js
const path = `${user.id}/cover-${roomId}.jpg`;
await supabase.storage.from('space-covers').upload(path, file,
  { upsert: true, contentType: file.type });
const { data } = supabase.storage.from('space-covers').getPublicUrl(path);
await supabase.rpc('spaces_host_update_room',
  { p_room: roomId, p_cover_url: data.publicUrl });
```

## Sending a gift and room chat (frontend contract)

```js
// Catalogue for display (active gifts, display order) and platform switch
const { data: gifts } = await supabase.from('gift_catalogue')
  .select('*').eq('active', true).order('sort_order');
const { data: setting } = await supabase.from('spaces_platform_settings')
  .select('value').eq('key', 'gifts_enabled').single();
const giftsOn = setting?.value === true;

// Send. p_host must be the room owner, the sender must be present in the
// live room, and platform + room gifts must be on. Generate ONE
// idempotency key per tap and reuse it on retry: the same key with the
// same details returns the original event instead of charging twice.
const { data: eventId, error } = await supabase.rpc('send_live_gift', {
  p_room: roomId, p_host: hostId, p_gift: 'crown',
  p_idempotency: crypto.randomUUID(), p_quantity: 2,
});
```

Gift errors are plain messages to show the user: "Gifts are switched off
right now", "Gifts are switched off in this room", "Insufficient QB",
"Join the room before sending a gift", "Unknown or paused gift".

```js
// Chat: read, post, subscribe. Only present participants can read/post;
// muted or banned users and chat_enabled = false rooms are refused by RLS.
const { data: messages } = await supabase.from('spaces_chat_messages')
  .select('*').eq('room_id', roomId)
  .order('created_at', { ascending: false }).limit(100);
await supabase.from('spaces_chat_messages')
  .insert({ room_id: roomId, sender_id: user.id, body: text });
supabase.channel(`space-chat-${roomId}`)
  .on('postgres_changes',
    { event: 'INSERT', schema: 'public', table: 'spaces_chat_messages',
      filter: `room_id=eq.${roomId}` },
    (payload) => appendMessage(payload.new))
  .subscribe();
```

The migration also adds `gift_events`, `spaces_rooms` and
`spaces_participants` to the realtime publication (RLS still applies), so
the gift feed and participant changes can be subscribed to the same way.
Chat messages cannot be edited or deleted by clients; `deleted_at` /
`deleted_by` exist for a future admin delete action, which is not in this
migration.

## Rollback notes

First, the soft rollback that loses nothing: switch gifts off platform-wide
(`admin_spaces_set_gifts_enabled` with `p_enabled: false`) and, if needed,
hide problem rooms. Most incidents should stop there.

A full rollback deletes the v4 tables and columns, which **permanently
loses** chat messages, warnings, bans, moderation audit rows, gift events,
wallets (including host `earned_qb`) and the ledger. Take a backup first
and only do this if v4 itself is the problem.

Order matters: restore the two replaced functions first (paste the
`spaces_join` function from
`supabase/migrations/20261027204500_spaces_open_mic_rooms.sql` and the
`spaces_request_speaker` function from
`supabase/migrations/20261023141148_spaces_audio_rooms_moderation.sql`,
each with its revoke/grant lines), because the v4 versions reference the
new columns and helpers. Then run:

```sql
begin;

drop function if exists public.admin_spaces_moderate(text, uuid, uuid, uuid, text, integer);
drop function if exists public.admin_gift_upsert(text, text, bigint, text, text, text, integer, integer, boolean);
drop function if exists public.admin_gift_set_active(text, boolean);
drop function if exists public.admin_gift_delete(text);
drop function if exists public.admin_spaces_set_gifts_enabled(boolean);
drop function if exists public.admin_spaces_grant_qb(uuid, bigint, text);
drop function if exists public.spaces_host_pin_speaker(uuid, uuid);
drop function if exists public.spaces_host_set_participant_role(uuid, uuid, text);
drop function if exists public.spaces_host_update_room(uuid, text, text, boolean, boolean, boolean);
drop function if exists public.send_live_gift(uuid, uuid, text, text, integer);

drop trigger if exists spaces_room_insert_guard_v4 on public.spaces_rooms;
drop function if exists private.spaces_room_insert_guard();
drop function if exists private.spaces_chat_rate_limit();

drop table if exists public.spaces_chat_messages;
drop table if exists public.spaces_moderation_actions;
drop table if exists public.spaces_bans;
drop table if exists public.spaces_warnings;
drop table if exists public.spaces_platform_settings;
drop table if exists public.qb_ledger;
drop table if exists public.gift_events;
drop table if exists public.qb_wallets;
drop table if exists public.gift_catalogue;

-- Restore the pre-v4 read/report policies
drop policy if exists spaces_room_visible on public.spaces_rooms;
create policy spaces_room_visible on public.spaces_rooms
  for select to authenticated
  using (owner_id = (select auth.uid()) or private.space_can_view(id));
drop policy if exists spaces_room_guest_public on public.spaces_rooms;
create policy spaces_room_guest_public on public.spaces_rooms
  for select to anon
  using (visibility = 'public' and status in ('scheduled', 'live'));
drop policy if exists spaces_participants_read on public.spaces_participants;
create policy spaces_participants_read on public.spaces_participants
  for select to authenticated
  using (private.space_is_participant(room_id));
drop policy if exists spaces_reports_admin_read on public.spaces_reports;
drop policy if exists spaces_reports_insert on public.spaces_reports;
create policy spaces_reports_insert on public.spaces_reports
  for insert to authenticated
  with check (reporter_id = (select auth.uid())
    and private.space_is_participant(room_id)
    and review_status = 'pending' and reviewed_at is null
    and reviewed_by is null and review_note is null);

alter table public.spaces_rooms
  drop column if exists cover_url,
  drop column if exists cover_emoji,
  drop column if exists gifts_enabled,
  drop column if exists chat_enabled,
  drop column if exists pinned_speaker_id,
  drop column if exists hidden;
alter table public.spaces_participants
  drop column if exists muted,
  drop column if exists muted_at,
  drop column if exists muted_by;
alter table public.spaces_reports
  drop column if exists status,
  drop column if exists action;

drop policy if exists space_covers_public_read on storage.objects;
drop policy if exists space_covers_own_upload on storage.objects;
drop policy if exists space_covers_own_update on storage.objects;
drop policy if exists space_covers_own_delete on storage.objects;
-- Only succeeds once the bucket is empty; delete cover objects first in
-- Storage if this errors, then re-run just this line.
delete from storage.buckets where id = 'space-covers';

drop function if exists private.is_space_admin();
drop function if exists private.space_ban_active(uuid, uuid);
drop function if exists private.spaces_gifts_platform_enabled();

commit;
notify pgrst, 'reload schema';
```

Notes on rollback: `review_status`/`reviewed_*` report columns stay (they
predate v4). Realtime publication entries for the dropped tables disappear
with the tables; `spaces_rooms`/`spaces_participants` stay published, which
is harmless. If the gifts prototype had been applied before v4, this
rollback removes its tables too rather than restoring the prototype.

## Known limits

- No QB purchase/top-up checkout and no host payout; admin QB credit only.
- Frontend is not wired by this migration (gift UI is still the local demo;
  chat/cover/admin screens need the RPCs above).
- Moderation changes database state immediately, but cutting live LiveKit
  audio for a muted/removed/banned user needs the frontend/LiveKit side to
  react; the database cannot disconnect a publisher by itself.
- Warning escalation is a recorded count, not an automatic ban threshold.
- No admin chat-message delete action yet (columns reserved).
- SQL was reviewed carefully but not executed against a live Supabase
  project from the authoring environment; the first real run is the test,
  which is why it is a single transaction with a final self-check.
