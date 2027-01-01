-- Blipmood Spaces v4: room covers, live gifts, room chat, admin moderation.
--
-- Run this file ONCE, whole, in the Supabase SQL editor (see
-- docs/SPACES_V4_ADMIN.md). It is one transaction: either everything applies
-- or nothing does. It is idempotent, so re-running it after a successful run
-- is safe (see the re-run notes in the doc: seeded gift name/price/video/
-- thumb/tier/sort_order are reset to the values below, while each gift's
-- active flag and host_share_bps, and the platform gifts on/off setting,
-- are preserved).
--
-- This migration SUPERSEDES 20261226140500_live_gifts_prototype.sql, which
-- was never applied to production. Do not run the prototype after this file:
-- its 4-argument send_live_gift would bypass the platform/room gift checks.
-- If the prototype was applied somewhere, this file upgrades its tables in
-- place and drops that old function signature.
--
-- Prerequisites (already live): the Spaces migrations
-- 20261023141148_spaces_audio_rooms_moderation.sql and
-- 20261027204500_spaces_open_mic_rooms.sql (spaces_rooms, spaces_participants,
-- spaces_reports, private.space_is_participant, private.space_can_view).
-- spaces_join below is the open-mic version copied exactly, plus ban, hidden
-- room and mute checks only.
--
-- QB note: this file creates wallets/ledger and the atomic send path, but no
-- purchase, top-up checkout or payout flow. Balances start at 0; an admin can
-- credit QB with admin_spaces_grant_qb() until a real funding flow exists.

BEGIN;

-- Fail clearly, before changing anything, if the Spaces base schema is absent.
DO $prereq$
BEGIN
  IF to_regclass('public.spaces_rooms') IS NULL
     OR to_regclass('public.spaces_participants') IS NULL
     OR to_regclass('public.spaces_reports') IS NULL THEN
    RAISE EXCEPTION 'Spaces base tables missing: apply the 20261023/20261027 Spaces migrations first';
  END IF;
END $prereq$;

CREATE SCHEMA IF NOT EXISTS private;
GRANT USAGE ON SCHEMA private TO authenticated;

-- ---------------------------------------------------------------------------
-- Admin identity
-- ---------------------------------------------------------------------------
-- An admin is any signed-in user with role 'admin' or 'super' in trusted
-- app_metadata (set only via the Supabase dashboard / service role), in
-- public.user_roles, or in the protected public.profiles.role column
-- (account_status must be 'active'). user_metadata is never trusted.
-- The function is built dynamically so a missing user_roles/profiles table
-- degrades to the remaining checks instead of failing the whole migration.
DO $admin_fn$
DECLARE
  v_cond text := $c$lower(coalesce((SELECT auth.jwt()) -> 'app_metadata' ->> 'role', '')) IN ('admin', 'super')$c$;
BEGIN
  IF to_regclass('public.user_roles') IS NOT NULL THEN
    v_cond := v_cond || $c$ OR EXISTS (
      SELECT 1 FROM public.user_roles ur
      WHERE ur.user_id = (SELECT auth.uid())
        AND lower(coalesce(ur.role, '')) IN ('admin', 'super'))$c$;
  END IF;
  IF to_regclass('public.profiles') IS NOT NULL THEN
    v_cond := v_cond || $c$ OR EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = (SELECT auth.uid())
        AND p.account_status = 'active'
        AND lower(coalesce(p.role, '')) IN ('admin', 'super'))$c$;
  END IF;
  EXECUTE format($f$
    CREATE OR REPLACE FUNCTION private.is_space_admin()
    RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $body$
      SELECT (SELECT auth.uid()) IS NOT NULL AND (%s)
    $body$ $f$, v_cond);
END $admin_fn$;
REVOKE ALL ON FUNCTION private.is_space_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.is_space_admin() TO authenticated;

-- ---------------------------------------------------------------------------
-- Rooms: cover, gift/chat switches, pinned speaker, hidden flag
-- ---------------------------------------------------------------------------
ALTER TABLE public.spaces_rooms
  ADD COLUMN IF NOT EXISTS cover_url text
    CHECK (cover_url IS NULL OR (char_length(cover_url) <= 2048
           AND cover_url !~* '^\s*(javascript|data):')),
  ADD COLUMN IF NOT EXISTS cover_emoji text
    CHECK (cover_emoji IS NULL OR char_length(cover_emoji) <= 16),
  ADD COLUMN IF NOT EXISTS gifts_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS chat_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS pinned_speaker_id uuid
    REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS hidden boolean NOT NULL DEFAULT false;

-- Mute state lives on the participant row so it survives leave/rejoin and
-- open-mic promotion (see spaces_join). Hosts clear it by making the person
-- a speaker again; admins clear it with the 'unmute' moderation action.
ALTER TABLE public.spaces_participants
  ADD COLUMN IF NOT EXISTS muted boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS muted_at timestamptz,
  ADD COLUMN IF NOT EXISTS muted_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS spaces_rooms_visible_live_idx
  ON public.spaces_rooms (status, starts_at DESC)
  WHERE visibility = 'public' AND NOT hidden;

-- A host creating a room must not pre-hide it or pin an arbitrary user;
-- those are admin/host-RPC actions after creation. Service-role inserts
-- (auth.uid() IS NULL) are left untouched.
CREATE OR REPLACE FUNCTION private.spaces_room_insert_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public AS $fn$
BEGIN
  IF (SELECT auth.uid()) IS NOT NULL AND NOT private.is_space_admin() THEN
    NEW.hidden := false;
    NEW.pinned_speaker_id := NULL;
  END IF;
  RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION private.spaces_room_insert_guard() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS spaces_room_insert_guard_v4 ON public.spaces_rooms;
CREATE TRIGGER spaces_room_insert_guard_v4
  BEFORE INSERT ON public.spaces_rooms
  FOR EACH ROW EXECUTE FUNCTION private.spaces_room_insert_guard();

-- Hidden rooms disappear from discovery and from other people's reads.
-- The owner and admins can still read them; existing participants keep
-- access through spaces_join/chat, they just cannot discover the room.
DROP POLICY IF EXISTS spaces_room_visible ON public.spaces_rooms;
CREATE POLICY spaces_room_visible ON public.spaces_rooms
  FOR SELECT TO authenticated
  USING (
    owner_id = (SELECT auth.uid())
    OR private.is_space_admin()
    OR (NOT hidden AND private.space_can_view(id))
  );
DROP POLICY IF EXISTS spaces_room_guest_public ON public.spaces_rooms;
CREATE POLICY spaces_room_guest_public ON public.spaces_rooms
  FOR SELECT TO anon
  USING (visibility = 'public' AND status IN ('scheduled', 'live') AND NOT hidden);

-- Admins need the participant list to moderate; participants keep theirs.
DROP POLICY IF EXISTS spaces_participants_read ON public.spaces_participants;
CREATE POLICY spaces_participants_read ON public.spaces_participants
  FOR SELECT TO authenticated
  USING (private.space_is_participant(room_id) OR private.is_space_admin());

GRANT SELECT, INSERT ON public.spaces_rooms TO authenticated;
GRANT SELECT ON public.spaces_rooms TO anon;
GRANT SELECT ON public.spaces_participants TO authenticated;

-- ---------------------------------------------------------------------------
-- Reports: moderation status/action on top of the existing review queue
-- ---------------------------------------------------------------------------
-- review_status/reviewed_at/reviewed_by/review_note already exist from
-- 20261023144927; they are re-asserted here so this file also works if that
-- migration was skipped. status/action are the v4 fields; the moderation RPC
-- keeps status and review_status in sync.
ALTER TABLE public.spaces_reports
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'reviewing', 'actioned', 'dismissed', 'resolved')),
  ADD COLUMN IF NOT EXISTS action text
    CHECK (action IS NULL OR action IN (
      'warn', 'mute', 'unmute', 'remove', 'ban_room', 'ban_platform',
      'unban_room', 'unban_platform', 'end_room', 'hide_room', 'unhide_room',
      'dismiss', 'resolve')),
  ADD COLUMN IF NOT EXISTS review_status text NOT NULL DEFAULT 'pending'
    CHECK (review_status IN ('pending', 'resolved', 'dismissed')),
  ADD COLUMN IF NOT EXISTS reviewed_at timestamptz,
  ADD COLUMN IF NOT EXISTS reviewed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS review_note text;

-- Backfill v4 status from the older review queue (no-op on re-runs).
UPDATE public.spaces_reports
SET status = review_status
WHERE status = 'pending' AND review_status <> 'pending';

CREATE INDEX IF NOT EXISTS spaces_reports_status_idx
  ON public.spaces_reports (status, created_at DESC);

-- Reporters can only file a fresh, unreviewed report about a room they are in.
DROP POLICY IF EXISTS spaces_reports_insert ON public.spaces_reports;
CREATE POLICY spaces_reports_insert ON public.spaces_reports
  FOR INSERT TO authenticated
  WITH CHECK (
    reporter_id = (SELECT auth.uid())
    AND private.space_is_participant(room_id)
    AND status = 'pending' AND action IS NULL
    AND review_status = 'pending' AND reviewed_at IS NULL
    AND reviewed_by IS NULL AND review_note IS NULL
  );
DROP POLICY IF EXISTS spaces_reports_admin_read ON public.spaces_reports;
CREATE POLICY spaces_reports_admin_read ON public.spaces_reports
  FOR SELECT TO authenticated
  USING (private.is_space_admin());
GRANT SELECT, INSERT ON public.spaces_reports TO authenticated;

-- ---------------------------------------------------------------------------
-- Moderation records: warnings, bans, audit actions
-- ---------------------------------------------------------------------------
-- room_id NULL on a ban means a platform-wide Spaces ban. expires_at NULL
-- means permanent until an admin lifts it (lifted_at/lifted_by).
CREATE TABLE IF NOT EXISTS public.spaces_warnings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id uuid REFERENCES public.spaces_rooms(id) ON DELETE SET NULL,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  issued_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  report_id uuid REFERENCES public.spaces_reports(id) ON DELETE SET NULL,
  reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 3 AND 500),
  escalation_count integer NOT NULL CHECK (escalation_count >= 1),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS spaces_warnings_user_idx
  ON public.spaces_warnings (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.spaces_bans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id uuid REFERENCES public.spaces_rooms(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  banned_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  report_id uuid REFERENCES public.spaces_reports(id) ON DELETE SET NULL,
  reason text NOT NULL DEFAULT '' CHECK (char_length(reason) <= 500),
  expires_at timestamptz,
  lifted_at timestamptz,
  lifted_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT spaces_bans_expiry_after_create
    CHECK (expires_at IS NULL OR expires_at > created_at)
);
-- At most one active ban per user per room, and one active platform ban.
CREATE UNIQUE INDEX IF NOT EXISTS spaces_bans_active_room_uidx
  ON public.spaces_bans (room_id, user_id)
  WHERE room_id IS NOT NULL AND lifted_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS spaces_bans_active_platform_uidx
  ON public.spaces_bans (user_id)
  WHERE room_id IS NULL AND lifted_at IS NULL;
CREATE INDEX IF NOT EXISTS spaces_bans_user_idx
  ON public.spaces_bans (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.spaces_moderation_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id uuid REFERENCES public.spaces_rooms(id) ON DELETE SET NULL,
  target_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  actor_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  report_id uuid REFERENCES public.spaces_reports(id) ON DELETE SET NULL,
  action text NOT NULL CHECK (action IN (
    'warn', 'mute', 'unmute', 'remove', 'ban_room', 'ban_platform',
    'unban_room', 'unban_platform', 'end_room', 'hide_room', 'unhide_room',
    'dismiss_report', 'resolve_report')),
  reason text NOT NULL DEFAULT '' CHECK (char_length(reason) <= 500),
  warning_count integer,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS spaces_moderation_actions_room_idx
  ON public.spaces_moderation_actions (room_id, created_at DESC);
CREATE INDEX IF NOT EXISTS spaces_moderation_actions_target_idx
  ON public.spaces_moderation_actions (target_user_id, created_at DESC);

ALTER TABLE public.spaces_warnings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.spaces_bans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.spaces_moderation_actions ENABLE ROW LEVEL SECURITY;

-- Read-only for clients; every write goes through admin_spaces_moderate().
DROP POLICY IF EXISTS spaces_warnings_read ON public.spaces_warnings;
CREATE POLICY spaces_warnings_read ON public.spaces_warnings
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR private.is_space_admin());
DROP POLICY IF EXISTS spaces_bans_read ON public.spaces_bans;
CREATE POLICY spaces_bans_read ON public.spaces_bans
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR private.is_space_admin());
DROP POLICY IF EXISTS spaces_moderation_actions_admin_read
  ON public.spaces_moderation_actions;
CREATE POLICY spaces_moderation_actions_admin_read
  ON public.spaces_moderation_actions
  FOR SELECT TO authenticated
  USING (private.is_space_admin());

REVOKE ALL ON TABLE public.spaces_warnings, public.spaces_bans,
  public.spaces_moderation_actions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.spaces_warnings, public.spaces_bans,
  public.spaces_moderation_actions TO authenticated;

-- True when the user has an active (unlifted, unexpired) platform ban, or an
-- active ban for p_room when p_room is given.
CREATE OR REPLACE FUNCTION private.space_ban_active(p_user uuid, p_room uuid DEFAULT NULL)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public AS $fn$
  SELECT p_user IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.spaces_bans b
    WHERE b.user_id = p_user
      AND b.lifted_at IS NULL
      AND (b.expires_at IS NULL OR b.expires_at > now())
      AND (b.room_id IS NULL OR b.room_id = p_room)
  )
$fn$;
REVOKE ALL ON FUNCTION private.space_ban_active(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.space_ban_active(uuid, uuid) TO authenticated;

-- ---------------------------------------------------------------------------
-- Room chat
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.spaces_chat_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id uuid NOT NULL REFERENCES public.spaces_rooms(id) ON DELETE CASCADE,
  sender_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  body text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  deleted_by uuid REFERENCES auth.users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS spaces_chat_messages_room_idx
  ON public.spaces_chat_messages (room_id, created_at DESC);
CREATE INDEX IF NOT EXISTS spaces_chat_messages_sender_idx
  ON public.spaces_chat_messages (sender_id, created_at DESC);

ALTER TABLE public.spaces_chat_messages ENABLE ROW LEVEL SECURITY;

-- Participants read live messages; admins also see soft-deleted ones.
DROP POLICY IF EXISTS spaces_chat_read ON public.spaces_chat_messages;
CREATE POLICY spaces_chat_read ON public.spaces_chat_messages
  FOR SELECT TO authenticated
  USING (
    private.is_space_admin()
    OR (deleted_at IS NULL AND private.space_is_participant(room_id))
  );
-- Only present, unmuted, unbanned participants may post, and only while the
-- room is live with chat switched on. Clients cannot edit/delete messages;
-- deleted_at/deleted_by are reserved for a future admin delete action.
DROP POLICY IF EXISTS spaces_chat_insert ON public.spaces_chat_messages;
CREATE POLICY spaces_chat_insert ON public.spaces_chat_messages
  FOR INSERT TO authenticated
  WITH CHECK (
    sender_id = (SELECT auth.uid())
    AND deleted_at IS NULL AND deleted_by IS NULL
    AND NOT private.space_ban_active((SELECT auth.uid()), room_id)
    AND EXISTS (
      SELECT 1
      FROM public.spaces_rooms r
      JOIN public.spaces_participants p
        ON p.room_id = r.id AND p.user_id = (SELECT auth.uid())
      WHERE r.id = room_id
        AND r.status = 'live' AND r.chat_enabled
        AND p.state = 'present' AND NOT p.muted
    )
  );
REVOKE ALL ON TABLE public.spaces_chat_messages FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.spaces_chat_messages TO authenticated;

-- Rate limit: at most 5 messages in 10 seconds and 20 in a minute per sender.
-- The advisory lock serialises one sender's inserts so concurrent requests
-- cannot race past the counts.
CREATE OR REPLACE FUNCTION private.spaces_chat_rate_limit()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public AS $fn$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('spaces_chat:' || NEW.sender_id::text));
  IF (SELECT count(*) FROM public.spaces_chat_messages m
      WHERE m.sender_id = NEW.sender_id
        AND m.created_at > now() - interval '10 seconds') >= 5
     OR (SELECT count(*) FROM public.spaces_chat_messages m
         WHERE m.sender_id = NEW.sender_id
           AND m.created_at > now() - interval '1 minute') >= 20 THEN
    RAISE EXCEPTION 'You are sending messages too fast. Slow down a little.'
      USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION private.spaces_chat_rate_limit() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS spaces_chat_rate_limit ON public.spaces_chat_messages;
CREATE TRIGGER spaces_chat_rate_limit
  BEFORE INSERT ON public.spaces_chat_messages
  FOR EACH ROW EXECUTE FUNCTION private.spaces_chat_rate_limit();

-- ---------------------------------------------------------------------------
-- Gifts: catalogue, wallets, events, ledger
-- ---------------------------------------------------------------------------
-- Created fresh here, or upgraded in place if the prototype was applied.
-- host_share_bps is the host's share in basis points (5000 = 50%), applied
-- to the gift total: host_qb = floor(price_qb * quantity * bps / 10000).
CREATE TABLE IF NOT EXISTS public.gift_catalogue (
  id text PRIMARY KEY CHECK (id ~ '^[a-z0-9][a-z0-9-]{0,63}$'),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
  price_qb bigint NOT NULL CHECK (price_qb > 0),
  video_path text NOT NULL DEFAULT ''
    CHECK (char_length(video_path) <= 512 AND video_path !~* '^\s*(javascript|data):'),
  thumb_path text
    CHECK (thumb_path IS NULL OR (char_length(thumb_path) <= 512
           AND thumb_path !~* '^\s*(javascript|data):')),
  tier text NOT NULL DEFAULT 'standard'
    CHECK (char_length(btrim(tier)) BETWEEN 1 AND 32),
  host_share_bps integer NOT NULL DEFAULT 5000
    CHECK (host_share_bps BETWEEN 0 AND 10000),
  sort_order integer NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.gift_catalogue
  ADD COLUMN IF NOT EXISTS thumb_path text
    CHECK (thumb_path IS NULL OR (char_length(thumb_path) <= 512
           AND thumb_path !~* '^\s*(javascript|data):')),
  ADD COLUMN IF NOT EXISTS tier text NOT NULL DEFAULT 'standard'
    CHECK (char_length(btrim(tier)) BETWEEN 1 AND 32),
  ADD COLUMN IF NOT EXISTS host_share_bps integer NOT NULL DEFAULT 5000
    CHECK (host_share_bps BETWEEN 0 AND 10000),
  ADD COLUMN IF NOT EXISTS sort_order integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

CREATE TABLE IF NOT EXISTS public.qb_wallets (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  balance_qb bigint NOT NULL DEFAULT 0 CHECK (balance_qb >= 0),
  earned_qb bigint NOT NULL DEFAULT 0 CHECK (earned_qb >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.gift_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id uuid REFERENCES public.spaces_rooms(id) ON DELETE SET NULL,
  sender_id uuid NOT NULL REFERENCES auth.users(id),
  host_id uuid NOT NULL REFERENCES auth.users(id),
  gift_id text NOT NULL REFERENCES public.gift_catalogue(id),
  quantity integer NOT NULL DEFAULT 1 CHECK (quantity BETWEEN 1 AND 999),
  unit_price_qb bigint NOT NULL DEFAULT 0 CHECK (unit_price_qb >= 0),
  price_qb bigint NOT NULL CHECK (price_qb >= 0),
  host_qb bigint NOT NULL CHECK (host_qb >= 0),
  platform_qb bigint NOT NULL CHECK (platform_qb >= 0),
  idempotency_key text NOT NULL UNIQUE
    CHECK (char_length(idempotency_key) BETWEEN 8 AND 128),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.gift_events
  ADD COLUMN IF NOT EXISTS quantity integer NOT NULL DEFAULT 1
    CHECK (quantity BETWEEN 1 AND 999),
  ADD COLUMN IF NOT EXISTS unit_price_qb bigint;
-- Prototype rows recorded only the total; with quantity 1 that is the unit price.
UPDATE public.gift_events SET unit_price_qb = price_qb WHERE unit_price_qb IS NULL;
ALTER TABLE public.gift_events
  ALTER COLUMN unit_price_qb SET DEFAULT 0,
  ALTER COLUMN unit_price_qb SET NOT NULL;
-- The prototype had no room foreign key. Add it if the existing rows allow;
-- orphan room ids from prototype testing must not block the whole migration.
DO $gift_room_fk$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conname = 'gift_events_room_fk'
      AND conrelid = 'public.gift_events'::regclass
  ) THEN
    BEGIN
      ALTER TABLE public.gift_events
        ADD CONSTRAINT gift_events_room_fk
        FOREIGN KEY (room_id) REFERENCES public.spaces_rooms(id) ON DELETE SET NULL;
    EXCEPTION WHEN foreign_key_violation THEN
      RAISE NOTICE 'gift_events has room_id values with no matching room; room foreign key skipped';
    END;
  END IF;
END $gift_room_fk$;
CREATE INDEX IF NOT EXISTS gift_events_room_idx
  ON public.gift_events (room_id, created_at DESC);
CREATE INDEX IF NOT EXISTS gift_events_sender_idx
  ON public.gift_events (sender_id, created_at DESC);
CREATE INDEX IF NOT EXISTS gift_events_host_idx
  ON public.gift_events (host_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.qb_ledger (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid NOT NULL,
  delta_qb bigint NOT NULL,
  kind text NOT NULL CHECK (char_length(btrim(kind)) BETWEEN 1 AND 64),
  gift_event_id uuid REFERENCES public.gift_events(id),
  reason text CHECK (reason IS NULL OR char_length(reason) <= 500),
  actor_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.qb_ledger
  ADD COLUMN IF NOT EXISTS reason text
    CHECK (reason IS NULL OR char_length(reason) <= 500),
  ADD COLUMN IF NOT EXISTS actor_id uuid
    REFERENCES auth.users(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS qb_ledger_user_idx
  ON public.qb_ledger (user_id, created_at DESC);

ALTER TABLE public.gift_catalogue ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.qb_wallets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gift_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.qb_ledger ENABLE ROW LEVEL SECURITY;

-- Catalogue: guests and members see active gifts; admins also see paused ones.
DROP POLICY IF EXISTS gift_catalogue_read ON public.gift_catalogue;
CREATE POLICY gift_catalogue_read ON public.gift_catalogue
  FOR SELECT TO anon USING (active);
DROP POLICY IF EXISTS gift_catalogue_read_auth ON public.gift_catalogue;
CREATE POLICY gift_catalogue_read_auth ON public.gift_catalogue
  FOR SELECT TO authenticated USING (active OR private.is_space_admin());
DROP POLICY IF EXISTS qb_wallet_own_read ON public.qb_wallets;
CREATE POLICY qb_wallet_own_read ON public.qb_wallets
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR private.is_space_admin());
-- Gift events are visible to sender, host, admins, and people in the room
-- (so the live gift feed can render for everyone present).
DROP POLICY IF EXISTS gift_events_party_read ON public.gift_events;
CREATE POLICY gift_events_party_read ON public.gift_events
  FOR SELECT TO authenticated
  USING (
    sender_id = (SELECT auth.uid())
    OR host_id = (SELECT auth.uid())
    OR private.is_space_admin()
    OR (room_id IS NOT NULL AND private.space_is_participant(room_id))
  );
DROP POLICY IF EXISTS qb_ledger_own_read ON public.qb_ledger;
CREATE POLICY qb_ledger_own_read ON public.qb_ledger
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR private.is_space_admin());

REVOKE ALL ON TABLE public.gift_catalogue, public.qb_wallets,
  public.gift_events, public.qb_ledger FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.gift_catalogue TO anon, authenticated;
GRANT SELECT ON public.qb_wallets, public.gift_events, public.qb_ledger
  TO authenticated;

-- Seed the 9 launch gifts (paths match assets/gifts/ and assets/js/live-gifts.mjs).
-- Re-running resets name/price/video/thumb/tier/sort_order for these ids but
-- preserves active and host_share_bps, so an admin pause or share change
-- survives a re-run. Admin-created gifts with other ids are untouched.
INSERT INTO public.gift_catalogue
  (id, name, price_qb, video_path, thumb_path, tier, host_share_bps, sort_order)
VALUES
  ('rose-dome',      'Rose Dome',      2,     'assets/gifts/01-rose-dome-green-screen.mp4',
   'assets/gifts/thumbs/01-rose-dome-green-screen.jpg',      'standard',  5000, 10),
  ('heart',          'Heart',          5,     'assets/gifts/02-heart-green-screen.mp4',
   'assets/gifts/thumbs/02-heart-green-screen.jpg',          'standard',  5000, 20),
  ('crown',          'Crown',          25,    'assets/gifts/03-crown-green-screen.mp4',
   'assets/gifts/thumbs/03-crown-green-screen.jpg',          'standard',  5000, 30),
  ('diamond',        'Diamond',        50,    'assets/gifts/04-diamond-green-screen.mp4',
   'assets/gifts/thumbs/04-diamond-green-screen.jpg',        'premium',   5000, 40),
  ('rocket',         'Rocket',         100,   'assets/gifts/05-rocket-green-screen.mp4',
   'assets/gifts/thumbs/05-rocket-green-screen.jpg',        'premium',   5000, 50),
  ('coin-shower',    'Coin Shower',    200,   'assets/gifts/06-coin-shower-green-screen.mp4',
   'assets/gifts/thumbs/06-coin-shower-green-screen.jpg',    'premium',   5000, 60),
  ('rosa-nebula',    'Rosa Nebula',    1500,  'assets/gifts/07-rosa-nebula-green-screen.mp4',
   'assets/gifts/thumbs/07-rosa-nebula-green-screen.jpg',    'luxury',    5000, 70),
  ('lion',           'Lion',           5000,  'assets/gifts/08-lion-green-screen.mp4',
   'assets/gifts/thumbs/08-lion-green-screen.jpg',          'luxury',    5000, 80),
  ('queen-universe', 'Queen Universe', 10000, 'assets/gifts/09-queen-universe-green-screen.mp4',
   'assets/gifts/thumbs/09-queen-universe-green-screen.jpg', 'legendary', 5000, 90)
ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  price_qb = EXCLUDED.price_qb,
  video_path = EXCLUDED.video_path,
  thumb_path = EXCLUDED.thumb_path,
  tier = EXCLUDED.tier,
  sort_order = EXCLUDED.sort_order,
  updated_at = now();

-- ---------------------------------------------------------------------------
-- Platform-wide Spaces settings (gifts on/off)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.spaces_platform_settings (
  key text PRIMARY KEY CHECK (char_length(btrim(key)) BETWEEN 1 AND 64),
  value jsonb NOT NULL,
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- Seed only when absent: re-running must not undo an admin's off switch.
INSERT INTO public.spaces_platform_settings (key, value)
VALUES ('gifts_enabled', 'true'::jsonb)
ON CONFLICT (key) DO NOTHING;

ALTER TABLE public.spaces_platform_settings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS spaces_platform_settings_read
  ON public.spaces_platform_settings;
CREATE POLICY spaces_platform_settings_read ON public.spaces_platform_settings
  FOR SELECT TO anon, authenticated USING (true);
REVOKE ALL ON TABLE public.spaces_platform_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.spaces_platform_settings TO anon, authenticated;

CREATE OR REPLACE FUNCTION private.spaces_gifts_platform_enabled()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public AS $fn$
  SELECT coalesce(
    (SELECT s.value = 'true'::jsonb
     FROM public.spaces_platform_settings s WHERE s.key = 'gifts_enabled'),
    true)
$fn$;
REVOKE ALL ON FUNCTION private.spaces_gifts_platform_enabled() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.spaces_gifts_platform_enabled() TO authenticated;

-- ---------------------------------------------------------------------------
-- Room cover storage: public read, each user uploads into their own folder
-- ---------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'space-covers', 'space-covers', true, 5242880,
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif']
)
ON CONFLICT (id) DO UPDATE SET
  public = true,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS space_covers_public_read ON storage.objects;
CREATE POLICY space_covers_public_read ON storage.objects
  FOR SELECT TO anon, authenticated
  USING (bucket_id = 'space-covers');
DROP POLICY IF EXISTS space_covers_own_upload ON storage.objects;
CREATE POLICY space_covers_own_upload ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'space-covers'
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
  );
DROP POLICY IF EXISTS space_covers_own_update ON storage.objects;
CREATE POLICY space_covers_own_update ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    bucket_id = 'space-covers'
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
  )
  WITH CHECK (
    bucket_id = 'space-covers'
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
  );
DROP POLICY IF EXISTS space_covers_own_delete ON storage.objects;
CREATE POLICY space_covers_own_delete ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'space-covers'
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
  );

-- ---------------------------------------------------------------------------
-- Host RPCs
-- ---------------------------------------------------------------------------
-- Pin a present speaker/host at the top of the room; p_user NULL unpins.
CREATE OR REPLACE FUNCTION public.spaces_host_pin_speaker(p_room uuid, p_user uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public AS $fn$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.spaces_rooms r
    WHERE r.id = p_room AND r.owner_id = (SELECT auth.uid())
      AND r.status <> 'ended'
  ) THEN
    RAISE EXCEPTION 'Only the host can pin a speaker' USING ERRCODE = '42501';
  END IF;
  IF p_user IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.spaces_participants p
    WHERE p.room_id = p_room AND p.user_id = p_user
      AND p.state = 'present' AND p.role IN ('speaker', 'host')
  ) THEN
    RAISE EXCEPTION 'Only a present speaker can be pinned' USING ERRCODE = '22023';
  END IF;
  UPDATE public.spaces_rooms SET pinned_speaker_id = p_user WHERE id = p_room;
  RETURN true;
END $fn$;

-- Make a present participant a speaker, or move a speaker back to listener.
-- Making someone a speaker also clears an admin mute (host override).
CREATE OR REPLACE FUNCTION public.spaces_host_set_participant_role(
  p_room uuid, p_user uuid, p_role text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public AS $fn$
BEGIN
  IF p_role IS NULL OR p_role NOT IN ('speaker', 'listener') THEN
    RAISE EXCEPTION 'Role must be speaker or listener' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.spaces_rooms r
    WHERE r.id = p_room AND r.owner_id = (SELECT auth.uid())
      AND r.status <> 'ended'
  ) THEN
    RAISE EXCEPTION 'Only the host can change participant roles'
      USING ERRCODE = '42501';
  END IF;
  UPDATE public.spaces_participants p
  SET role = p_role,
      muted = CASE WHEN p_role = 'speaker' THEN false ELSE p.muted END,
      muted_at = CASE WHEN p_role = 'speaker' THEN NULL ELSE p.muted_at END,
      muted_by = CASE WHEN p_role = 'speaker' THEN NULL ELSE p.muted_by END
  WHERE p.room_id = p_room AND p.user_id = p_user
    AND p.state = 'present' AND p.role <> 'host';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Participant is not present in this room'
      USING ERRCODE = '22023';
  END IF;
  IF p_role = 'speaker' THEN
    UPDATE public.spaces_speaker_requests
    SET status = 'approved', updated_at = now()
    WHERE room_id = p_room AND user_id = p_user AND status = 'pending';
  ELSE
    -- A listener cannot stay pinned as the featured speaker.
    UPDATE public.spaces_rooms SET pinned_speaker_id = NULL
    WHERE id = p_room AND pinned_speaker_id = p_user;
  END IF;
  RETURN true;
END $fn$;

-- Host room settings. NULL parameters keep the current value;
-- p_clear_cover removes the cover image and emoji.
CREATE OR REPLACE FUNCTION public.spaces_host_update_room(
  p_room uuid,
  p_cover_url text DEFAULT NULL,
  p_cover_emoji text DEFAULT NULL,
  p_gifts_enabled boolean DEFAULT NULL,
  p_chat_enabled boolean DEFAULT NULL,
  p_clear_cover boolean DEFAULT false)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public AS $fn$
BEGIN
  IF p_cover_url IS NOT NULL AND (char_length(p_cover_url) > 2048
      OR p_cover_url ~* '^\s*(javascript|data):') THEN
    RAISE EXCEPTION 'Cover URL is not allowed' USING ERRCODE = '22023';
  END IF;
  IF p_cover_emoji IS NOT NULL AND char_length(p_cover_emoji) > 16 THEN
    RAISE EXCEPTION 'Cover emoji is too long' USING ERRCODE = '22023';
  END IF;
  UPDATE public.spaces_rooms r
  SET cover_url = CASE WHEN p_clear_cover THEN NULL
                       ELSE coalesce(p_cover_url, r.cover_url) END,
      cover_emoji = CASE WHEN p_clear_cover THEN NULL
                         ELSE coalesce(p_cover_emoji, r.cover_emoji) END,
      gifts_enabled = coalesce(p_gifts_enabled, r.gifts_enabled),
      chat_enabled = coalesce(p_chat_enabled, r.chat_enabled)
  WHERE r.id = p_room AND r.owner_id = (SELECT auth.uid())
    AND r.status <> 'ended';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Only the host can update this room' USING ERRCODE = '42501';
  END IF;
  RETURN true;
END $fn$;

REVOKE ALL ON FUNCTION
  public.spaces_host_pin_speaker(uuid, uuid),
  public.spaces_host_set_participant_role(uuid, uuid, text),
  public.spaces_host_update_room(uuid, text, text, boolean, boolean, boolean)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION
  public.spaces_host_pin_speaker(uuid, uuid),
  public.spaces_host_set_participant_role(uuid, uuid, text),
  public.spaces_host_update_room(uuid, text, text, boolean, boolean, boolean)
  TO authenticated;

-- ---------------------------------------------------------------------------
-- Admin RPCs: gifts catalogue, platform switch, QB credit
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_gift_upsert(
  p_id text,
  p_name text,
  p_price_qb bigint,
  p_video_path text,
  p_thumb_path text DEFAULT NULL,
  p_tier text DEFAULT 'standard',
  p_host_share_bps integer DEFAULT 5000,
  p_sort_order integer DEFAULT 0,
  p_active boolean DEFAULT true)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public AS $fn$
BEGIN
  IF NOT private.is_space_admin() THEN
    RAISE EXCEPTION 'Admin permission required' USING ERRCODE = '42501';
  END IF;
  IF p_id IS NULL OR p_id !~ '^[a-z0-9][a-z0-9-]{0,63}$'
     OR char_length(btrim(coalesce(p_name, ''))) NOT BETWEEN 1 AND 80
     OR coalesce(p_price_qb, 0) <= 0 OR p_price_qb > 1000000000
     OR char_length(coalesce(p_video_path, '')) > 512
     OR coalesce(p_video_path, '') ~* '^\s*(javascript|data):'
     OR char_length(coalesce(p_thumb_path, '')) > 512
     OR coalesce(p_thumb_path, '') ~* '^\s*(javascript|data):'
     OR char_length(btrim(coalesce(p_tier, ''))) NOT BETWEEN 1 AND 32
     OR coalesce(p_host_share_bps, -1) NOT BETWEEN 0 AND 10000 THEN
    RAISE EXCEPTION 'Invalid gift values' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.gift_catalogue AS g
    (id, name, price_qb, video_path, thumb_path, tier, host_share_bps,
     sort_order, active, updated_at)
  VALUES
    (p_id, btrim(p_name), p_price_qb, coalesce(p_video_path, ''), p_thumb_path,
     btrim(p_tier), p_host_share_bps, coalesce(p_sort_order, 0),
     coalesce(p_active, true), now())
  ON CONFLICT (id) DO UPDATE SET
    name = EXCLUDED.name,
    price_qb = EXCLUDED.price_qb,
    video_path = EXCLUDED.video_path,
    thumb_path = EXCLUDED.thumb_path,
    tier = EXCLUDED.tier,
    host_share_bps = EXCLUDED.host_share_bps,
    sort_order = EXCLUDED.sort_order,
    active = EXCLUDED.active,
    updated_at = now();
  RETURN p_id;
END $fn$;

-- Pause (p_active false) or resume a gift without deleting its history.
CREATE OR REPLACE FUNCTION public.admin_gift_set_active(p_id text, p_active boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public AS $fn$
BEGIN
  IF NOT private.is_space_admin() THEN
    RAISE EXCEPTION 'Admin permission required' USING ERRCODE = '42501';
  END IF;
  UPDATE public.gift_catalogue
  SET active = coalesce(p_active, active), updated_at = now()
  WHERE id = p_id;
  RETURN FOUND;
END $fn$;

-- Delete is only for gifts never sent; sent gifts must be paused instead so
-- gift_events/ledger history stays intact.
CREATE OR REPLACE FUNCTION public.admin_gift_delete(p_id text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public AS $fn$
BEGIN
  IF NOT private.is_space_admin() THEN
    RAISE EXCEPTION 'Admin permission required' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.gift_events WHERE gift_id = p_id) THEN
    RAISE EXCEPTION 'This gift has been sent before; pause it instead of deleting'
      USING ERRCODE = '22023';
  END IF;
  DELETE FROM public.gift_catalogue WHERE id = p_id;
  RETURN FOUND;
END $fn$;

CREATE OR REPLACE FUNCTION public.admin_spaces_set_gifts_enabled(p_enabled boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public AS $fn$
BEGIN
  IF NOT private.is_space_admin() THEN
    RAISE EXCEPTION 'Admin permission required' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.spaces_platform_settings (key, value, updated_by, updated_at)
  VALUES ('gifts_enabled', to_jsonb(coalesce(p_enabled, true)),
          (SELECT auth.uid()), now())
  ON CONFLICT (key) DO UPDATE SET
    value = EXCLUDED.value,
    updated_by = EXCLUDED.updated_by,
    updated_at = now();
  RETURN coalesce(p_enabled, true);
END $fn$;

-- Credit (positive) or debit (negative) a user's spendable QB until a real
-- purchase flow exists. Every adjustment is written to the ledger with the
-- admin's reason; the balance can never go below zero.
CREATE OR REPLACE FUNCTION public.admin_spaces_grant_qb(
  p_user uuid, p_amount_qb bigint, p_reason text)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public AS $fn$
DECLARE
  v_balance bigint;
BEGIN
  IF NOT private.is_space_admin() THEN
    RAISE EXCEPTION 'Admin permission required' USING ERRCODE = '42501';
  END IF;
  IF p_user IS NULL OR coalesce(p_amount_qb, 0) = 0
     OR char_length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 500
     OR NOT EXISTS (SELECT 1 FROM auth.users WHERE id = p_user) THEN
    RAISE EXCEPTION 'Invalid QB adjustment' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.qb_wallets (user_id) VALUES (p_user)
  ON CONFLICT (user_id) DO NOTHING;
  UPDATE public.qb_wallets
  SET balance_qb = balance_qb + p_amount_qb, updated_at = now()
  WHERE user_id = p_user AND balance_qb + p_amount_qb >= 0
  RETURNING balance_qb INTO v_balance;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Adjustment would make the QB balance negative'
      USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.qb_ledger (user_id, delta_qb, kind, reason, actor_id)
  VALUES (p_user, p_amount_qb,
          CASE WHEN p_amount_qb > 0 THEN 'admin_grant' ELSE 'admin_debit' END,
          btrim(p_reason), (SELECT auth.uid()));
  RETURN v_balance;
END $fn$;

REVOKE ALL ON FUNCTION
  public.admin_gift_upsert(text, text, bigint, text, text, text, integer, integer, boolean),
  public.admin_gift_set_active(text, boolean),
  public.admin_gift_delete(text),
  public.admin_spaces_set_gifts_enabled(boolean),
  public.admin_spaces_grant_qb(uuid, bigint, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION
  public.admin_gift_upsert(text, text, bigint, text, text, text, integer, integer, boolean),
  public.admin_gift_set_active(text, boolean),
  public.admin_gift_delete(text),
  public.admin_spaces_set_gifts_enabled(boolean),
  public.admin_spaces_grant_qb(uuid, bigint, text)
  TO authenticated;

-- ---------------------------------------------------------------------------
-- Admin moderation: one RPC for reports and rooms
-- ---------------------------------------------------------------------------
-- Actions: warn, mute, unmute, remove, ban_room, ban_platform, unban_room,
-- unban_platform, end_room, hide_room, unhide_room, dismiss_report,
-- resolve_report. When p_report is given, room/target default from the
-- report (reported_id) and the report is closed with the action recorded.
-- p_duration_hours applies to bans only; NULL means permanent until lifted.
-- Every call writes a spaces_moderation_actions audit row; warn also writes
-- a spaces_warnings row whose escalation_count is that user's warning total.
CREATE OR REPLACE FUNCTION public.admin_spaces_moderate(
  p_action text,
  p_room uuid DEFAULT NULL,
  p_target_user uuid DEFAULT NULL,
  p_report uuid DEFAULT NULL,
  p_reason text DEFAULT NULL,
  p_duration_hours integer DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public AS $fn$
DECLARE
  v_actor uuid := (SELECT auth.uid());
  v_reason text := btrim(coalesce(p_reason, ''));
  v_report public.spaces_reports%ROWTYPE;
  v_room_owner uuid;
  v_warning_count integer;
  v_ban_id uuid;
  v_expires timestamptz;
BEGIN
  IF NOT private.is_space_admin() THEN
    RAISE EXCEPTION 'Admin permission required' USING ERRCODE = '42501';
  END IF;
  IF p_action IS NULL OR p_action NOT IN (
    'warn', 'mute', 'unmute', 'remove', 'ban_room', 'ban_platform',
    'unban_room', 'unban_platform', 'end_room', 'hide_room', 'unhide_room',
    'dismiss_report', 'resolve_report') THEN
    RAISE EXCEPTION 'Unknown moderation action' USING ERRCODE = '22023';
  END IF;
  IF char_length(v_reason) > 500
     OR (p_action IN ('warn', 'ban_room', 'ban_platform')
         AND char_length(v_reason) < 3)
     OR (p_duration_hours IS NOT NULL
         AND p_duration_hours NOT BETWEEN 1 AND 8760) THEN
    RAISE EXCEPTION 'Invalid moderation values' USING ERRCODE = '22023';
  END IF;

  IF p_report IS NOT NULL THEN
    SELECT * INTO v_report FROM public.spaces_reports WHERE id = p_report;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Report not found' USING ERRCODE = '22023';
    END IF;
    IF p_room IS NOT NULL AND p_room <> v_report.room_id THEN
      RAISE EXCEPTION 'Report belongs to a different room' USING ERRCODE = '22023';
    END IF;
    p_room := v_report.room_id;
    p_target_user := coalesce(p_target_user, v_report.reported_id);
  END IF;
  IF p_action IN ('dismiss_report', 'resolve_report') AND p_report IS NULL THEN
    RAISE EXCEPTION 'A report is required for this action' USING ERRCODE = '22023';
  END IF;
  IF p_action IN ('mute', 'unmute', 'remove', 'ban_room', 'unban_room',
                  'end_room', 'hide_room', 'unhide_room') AND p_room IS NULL THEN
    RAISE EXCEPTION 'A room is required for this action' USING ERRCODE = '22023';
  END IF;
  IF p_action IN ('warn', 'mute', 'unmute', 'remove', 'ban_room',
                  'ban_platform', 'unban_room', 'unban_platform')
     AND p_target_user IS NULL THEN
    RAISE EXCEPTION 'A target user is required for this action'
      USING ERRCODE = '22023';
  END IF;
  IF p_target_user = v_actor
     AND p_action IN ('warn', 'mute', 'remove', 'ban_room', 'ban_platform') THEN
    RAISE EXCEPTION 'You cannot moderate yourself' USING ERRCODE = '22023';
  END IF;
  IF p_room IS NOT NULL THEN
    SELECT owner_id INTO v_room_owner FROM public.spaces_rooms WHERE id = p_room;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Room not found' USING ERRCODE = '22023';
    END IF;
  END IF;
  v_expires := CASE WHEN p_duration_hours IS NULL THEN NULL
                    ELSE now() + make_interval(hours => p_duration_hours) END;

  IF p_action = 'warn' THEN
    SELECT count(*) + 1 INTO v_warning_count
    FROM public.spaces_warnings WHERE user_id = p_target_user;
    INSERT INTO public.spaces_warnings
      (room_id, user_id, issued_by, report_id, reason, escalation_count)
    VALUES (p_room, p_target_user, v_actor, p_report, v_reason, v_warning_count);

  ELSIF p_action = 'mute' THEN
    UPDATE public.spaces_participants
    SET muted = true, muted_at = now(), muted_by = v_actor,
        role = CASE WHEN role = 'speaker' THEN 'listener' ELSE role END
    WHERE room_id = p_room AND user_id = p_target_user
      AND state = 'present' AND role <> 'host';
    IF NOT FOUND THEN
      RAISE EXCEPTION 'That user is not a present non-host participant; use ban_room instead'
        USING ERRCODE = '22023';
    END IF;
    UPDATE public.spaces_rooms SET pinned_speaker_id = NULL
    WHERE id = p_room AND pinned_speaker_id = p_target_user;

  ELSIF p_action = 'unmute' THEN
    UPDATE public.spaces_participants
    SET muted = false, muted_at = NULL, muted_by = NULL
    WHERE room_id = p_room AND user_id = p_target_user AND state = 'present';
    IF NOT FOUND THEN
      RAISE EXCEPTION 'That user is not present in this room'
        USING ERRCODE = '22023';
    END IF;

  ELSIF p_action = 'remove' THEN
    UPDATE public.spaces_participants
    SET state = 'removed', last_seen_at = now()
    WHERE room_id = p_room AND user_id = p_target_user
      AND state = 'present' AND role <> 'host';
    IF NOT FOUND THEN
      RAISE EXCEPTION 'That user is not a present non-host participant; use ban_room or end_room instead'
        USING ERRCODE = '22023';
    END IF;
    UPDATE public.spaces_speaker_requests
    SET status = 'denied', updated_at = now()
    WHERE room_id = p_room AND user_id = p_target_user AND status = 'pending';
    UPDATE public.spaces_rooms SET pinned_speaker_id = NULL
    WHERE id = p_room AND pinned_speaker_id = p_target_user;

  ELSIF p_action = 'ban_room' THEN
    INSERT INTO public.spaces_bans AS b
      (room_id, user_id, banned_by, report_id, reason, expires_at)
    VALUES (p_room, p_target_user, v_actor, p_report, v_reason, v_expires)
    ON CONFLICT (room_id, user_id)
      WHERE room_id IS NOT NULL AND lifted_at IS NULL
    DO UPDATE SET banned_by = EXCLUDED.banned_by,
                  report_id = EXCLUDED.report_id,
                  reason = EXCLUDED.reason,
                  expires_at = EXCLUDED.expires_at
    RETURNING b.id INTO v_ban_id;
    UPDATE public.spaces_participants
    SET state = 'removed', last_seen_at = now()
    WHERE room_id = p_room AND user_id = p_target_user AND state = 'present';
    UPDATE public.spaces_speaker_requests
    SET status = 'denied', updated_at = now()
    WHERE room_id = p_room AND user_id = p_target_user AND status = 'pending';
    UPDATE public.spaces_rooms SET pinned_speaker_id = NULL
    WHERE id = p_room AND pinned_speaker_id = p_target_user;

  ELSIF p_action = 'ban_platform' THEN
    INSERT INTO public.spaces_bans AS b
      (room_id, user_id, banned_by, report_id, reason, expires_at)
    VALUES (NULL, p_target_user, v_actor, p_report, v_reason, v_expires)
    ON CONFLICT (user_id)
      WHERE room_id IS NULL AND lifted_at IS NULL
    DO UPDATE SET banned_by = EXCLUDED.banned_by,
                  report_id = EXCLUDED.report_id,
                  reason = EXCLUDED.reason,
                  expires_at = EXCLUDED.expires_at
    RETURNING b.id INTO v_ban_id;
    UPDATE public.spaces_participants
    SET state = 'removed', last_seen_at = now()
    WHERE user_id = p_target_user AND state = 'present';
    UPDATE public.spaces_rooms SET pinned_speaker_id = NULL
    WHERE pinned_speaker_id = p_target_user;

  ELSIF p_action IN ('unban_room', 'unban_platform') THEN
    UPDATE public.spaces_bans
    SET lifted_at = now(), lifted_by = v_actor
    WHERE user_id = p_target_user AND lifted_at IS NULL
      AND room_id IS NOT DISTINCT FROM
          CASE WHEN p_action = 'unban_room' THEN p_room ELSE NULL END
    RETURNING id INTO v_ban_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'No active ban found to lift' USING ERRCODE = '22023';
    END IF;
    -- Removed rows block rejoining; park them as 'left' so a lifted ban
    -- actually lets the person back in (any other active ban still blocks).
    UPDATE public.spaces_participants
    SET state = 'left', last_seen_at = now()
    WHERE user_id = p_target_user AND state = 'removed'
      AND (p_action = 'unban_platform' OR room_id = p_room);

  ELSIF p_action = 'end_room' THEN
    UPDATE public.spaces_rooms
    SET status = 'ended', ended_at = coalesce(ended_at, now()),
        pinned_speaker_id = NULL
    WHERE id = p_room AND status <> 'ended';

  ELSIF p_action = 'hide_room' THEN
    UPDATE public.spaces_rooms SET hidden = true WHERE id = p_room;

  ELSIF p_action = 'unhide_room' THEN
    UPDATE public.spaces_rooms SET hidden = false WHERE id = p_room;
  END IF;

  IF p_target_user IS NOT NULL AND v_warning_count IS NULL THEN
    SELECT count(*) INTO v_warning_count
    FROM public.spaces_warnings WHERE user_id = p_target_user;
  END IF;

  -- Close the report with the action recorded (dismiss/resolve included).
  IF p_report IS NOT NULL THEN
    UPDATE public.spaces_reports
    SET status = CASE p_action
                   WHEN 'dismiss_report' THEN 'dismissed'
                   WHEN 'resolve_report' THEN 'resolved'
                   ELSE 'actioned' END,
        review_status = CASE WHEN p_action = 'dismiss_report'
                             THEN 'dismissed' ELSE 'resolved' END,
        action = CASE p_action
                   WHEN 'dismiss_report' THEN 'dismiss'
                   WHEN 'resolve_report' THEN 'resolve'
                   ELSE p_action END,
        reviewed_at = now(),
        reviewed_by = v_actor,
        review_note = nullif(v_reason, '')
    WHERE id = p_report;
  END IF;

  INSERT INTO public.spaces_moderation_actions
    (room_id, target_user_id, actor_id, report_id, action, reason,
     warning_count, metadata)
  VALUES
    (p_room, p_target_user, v_actor, p_report, p_action, v_reason,
     v_warning_count,
     jsonb_build_object('ban_id', v_ban_id, 'expires_at', v_expires,
                        'duration_hours', p_duration_hours));

  RETURN jsonb_build_object(
    'ok', true,
    'action', p_action,
    'room_id', p_room,
    'target_user_id', p_target_user,
    'report_id', p_report,
    'warning_count', v_warning_count,
    'ban_id', v_ban_id,
    'expires_at', v_expires);
END $fn$;
REVOKE ALL ON FUNCTION
  public.admin_spaces_moderate(text, uuid, uuid, uuid, text, integer)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION
  public.admin_spaces_moderate(text, uuid, uuid, uuid, text, integer)
  TO authenticated;

-- ---------------------------------------------------------------------------
-- Sending gifts (atomic; clients never update balances directly)
-- ---------------------------------------------------------------------------
-- Drop the prototype 4-argument version so it cannot bypass these checks.
-- Callers using 4 named arguments still match this function via the
-- p_quantity default.
DROP FUNCTION IF EXISTS public.send_live_gift(uuid, uuid, text, text);
CREATE OR REPLACE FUNCTION public.send_live_gift(
  p_room uuid,
  p_host uuid,
  p_gift text,
  p_idempotency text,
  p_quantity integer DEFAULT 1)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public AS $fn$
DECLARE
  v_sender uuid := (SELECT auth.uid());
  v_room public.spaces_rooms%ROWTYPE;
  v_gift public.gift_catalogue%ROWTYPE;
  v_existing public.gift_events%ROWTYPE;
  v_total bigint;
  v_host_qb bigint;
  v_balance bigint;
  v_event uuid;
BEGIN
  IF v_sender IS NULL THEN
    RAISE EXCEPTION 'Sign in required' USING ERRCODE = '42501';
  END IF;
  IF p_room IS NULL OR p_host IS NULL OR v_sender = p_host
     OR coalesce(p_quantity, 0) NOT BETWEEN 1 AND 999
     OR char_length(coalesce(p_idempotency, '')) NOT BETWEEN 8 AND 128 THEN
    RAISE EXCEPTION 'Invalid gift request' USING ERRCODE = '22023';
  END IF;

  -- Serialise retries with the same idempotency key, then replay safely:
  -- the same key with the same details returns the original event, even if
  -- gifts have since been switched off. A reused key with different
  -- details is an error, never a second charge.
  PERFORM pg_advisory_xact_lock(hashtext('send_live_gift:' || p_idempotency));
  SELECT * INTO v_existing FROM public.gift_events
  WHERE idempotency_key = p_idempotency;
  IF FOUND THEN
    IF v_existing.sender_id = v_sender AND v_existing.host_id = p_host
       AND v_existing.gift_id = p_gift AND v_existing.room_id = p_room
       AND v_existing.quantity = p_quantity THEN
      RETURN v_existing.id;
    END IF;
    RAISE EXCEPTION 'Idempotency key already used for a different gift'
      USING ERRCODE = '22023';
  END IF;

  IF NOT private.spaces_gifts_platform_enabled() THEN
    RAISE EXCEPTION 'Gifts are switched off right now' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_room FROM public.spaces_rooms WHERE id = p_room FOR SHARE;
  IF NOT FOUND OR v_room.status <> 'live' THEN
    RAISE EXCEPTION 'Room is not live' USING ERRCODE = '22023';
  END IF;
  IF NOT v_room.gifts_enabled THEN
    RAISE EXCEPTION 'Gifts are switched off in this room' USING ERRCODE = '22023';
  END IF;
  IF v_room.owner_id <> p_host THEN
    RAISE EXCEPTION 'Gifts go to the room host' USING ERRCODE = '22023';
  END IF;
  IF private.space_ban_active(v_sender, p_room) THEN
    RAISE EXCEPTION 'You cannot send gifts in this Space' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.spaces_participants p
    WHERE p.room_id = p_room AND p.user_id = v_sender AND p.state = 'present'
  ) THEN
    RAISE EXCEPTION 'Join the room before sending a gift' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_gift FROM public.gift_catalogue
  WHERE id = p_gift AND active FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Unknown or paused gift' USING ERRCODE = '22023';
  END IF;

  v_total := v_gift.price_qb * p_quantity;
  v_host_qb := (v_total * v_gift.host_share_bps) / 10000;

  INSERT INTO public.qb_wallets (user_id) VALUES (v_sender), (p_host)
  ON CONFLICT (user_id) DO NOTHING;
  -- Lock both wallets in a fixed order so two people gifting each other at
  -- the same time cannot deadlock.
  PERFORM 1 FROM public.qb_wallets
  WHERE user_id IN (v_sender, p_host) ORDER BY user_id FOR UPDATE;
  SELECT balance_qb INTO v_balance FROM public.qb_wallets
  WHERE user_id = v_sender;
  IF v_balance < v_total THEN
    RAISE EXCEPTION 'Insufficient QB' USING ERRCODE = '22023';
  END IF;
  UPDATE public.qb_wallets
  SET balance_qb = balance_qb - v_total, updated_at = now()
  WHERE user_id = v_sender;
  UPDATE public.qb_wallets
  SET earned_qb = earned_qb + v_host_qb, updated_at = now()
  WHERE user_id = p_host;

  INSERT INTO public.gift_events
    (room_id, sender_id, host_id, gift_id, quantity, unit_price_qb,
     price_qb, host_qb, platform_qb, idempotency_key)
  VALUES
    (p_room, v_sender, p_host, p_gift, p_quantity, v_gift.price_qb,
     v_total, v_host_qb, v_total - v_host_qb, p_idempotency)
  RETURNING id INTO v_event;
  INSERT INTO public.qb_ledger (user_id, delta_qb, kind, gift_event_id)
  VALUES (v_sender, -v_total, 'gift_send', v_event),
         (p_host, v_host_qb, 'gift_receive', v_event);
  RETURN v_event;
END $fn$;
REVOKE ALL ON FUNCTION
  public.send_live_gift(uuid, uuid, text, text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION
  public.send_live_gift(uuid, uuid, text, text, integer) TO authenticated;

-- ---------------------------------------------------------------------------
-- Joining: open-mic version preserved, plus ban/hidden/mute enforcement
-- ---------------------------------------------------------------------------
-- This is 20261027204500_spaces_open_mic_rooms.sql spaces_join copied
-- exactly, with only these additions:
--   1. an active room/platform ban blocks joining (even for the owner);
--   2. a hidden room refuses NEW joiners (owner, admins and people already
--      present may rejoin, so hiding a room does not kick its audience);
--   3. a muted participant is not promoted back to speaker by open-mic.
CREATE OR REPLACE FUNCTION public.spaces_join(p_room uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public AS $function$
DECLARE r public.spaces_rooms%ROWTYPE; current_role text;
BEGIN
 IF (SELECT auth.uid()) IS NULL THEN
   RAISE EXCEPTION 'Sign in required' USING ERRCODE='42501';
 END IF;
 SELECT * INTO r FROM public.spaces_rooms WHERE id=p_room FOR UPDATE;
 IF NOT FOUND OR r.status<>'live'
    OR now()>r.starts_at+make_interval(mins=>r.max_duration_minutes) THEN
   RAISE EXCEPTION 'Room is not live' USING ERRCODE='22023';
 END IF;
 -- v4 addition 1: bans.
 IF private.space_ban_active((SELECT auth.uid()), p_room) THEN
   RAISE EXCEPTION 'You are banned from this Space' USING ERRCODE='42501';
 END IF;
 -- v4 addition 2: hidden rooms take no new joiners.
 IF r.hidden AND r.owner_id<>(SELECT auth.uid())
    AND NOT private.is_space_admin()
    AND NOT EXISTS(SELECT 1 FROM public.spaces_participants
      WHERE room_id=p_room AND user_id=(SELECT auth.uid())
        AND state='present') THEN
   RAISE EXCEPTION 'Room is not live' USING ERRCODE='22023';
 END IF;
 IF r.visibility='invite' AND r.owner_id<>(SELECT auth.uid()) AND NOT EXISTS(
    SELECT 1 FROM public.spaces_invites i WHERE i.room_id=p_room
      AND i.user_id=(SELECT auth.uid())) THEN
   RAISE EXCEPTION 'Invitation required' USING ERRCODE='42501';
 END IF;
 IF EXISTS(
    SELECT 1 FROM public.spaces_participants WHERE room_id=p_room
       AND user_id=(SELECT auth.uid()) AND state='removed') THEN
   RAISE EXCEPTION 'Access to this room has been removed' USING ERRCODE='42501';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.spaces_participants WHERE room_id=p_room
   AND user_id=(SELECT auth.uid()) AND state='present')
   AND r.owner_id<>(SELECT auth.uid()) AND (
    SELECT count(*) FROM public.spaces_participants WHERE room_id=p_room
    AND state='present' AND last_seen_at>now()-interval '2 minutes'
   )>=r.capacity THEN
   RAISE EXCEPTION 'Room is full' USING ERRCODE='22023';
 END IF;
 INSERT INTO public.spaces_participants(room_id,user_id,role,state,last_seen_at)
 VALUES(p_room,(SELECT auth.uid()),
   CASE WHEN r.owner_id=(SELECT auth.uid()) THEN 'host'
     WHEN r.speaking_mode='open' THEN 'speaker' ELSE 'listener' END,
   'present',now())
 ON CONFLICT(room_id,user_id) DO UPDATE
 SET state='present',last_seen_at=now(),
 role=CASE
   WHEN r.owner_id=(SELECT auth.uid()) THEN 'host'
   -- v4 addition 3: a mute survives rejoining an open-mic room.
   WHEN public.spaces_participants.muted THEN 'listener'
   WHEN r.speaking_mode='open' AND public.spaces_participants.role='listener' THEN 'speaker'
   ELSE public.spaces_participants.role END
 WHERE public.spaces_participants.state<>'removed';
 SELECT role INTO current_role FROM public.spaces_participants
 WHERE room_id=p_room AND user_id=(SELECT auth.uid()) AND state='present';
 RETURN current_role;
END $function$;
REVOKE ALL ON FUNCTION public.spaces_join(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.spaces_join(uuid) TO authenticated;

-- Speaker requests: original function plus one condition, so a muted
-- participant cannot request the microphone until unmuted.
CREATE OR REPLACE FUNCTION public.spaces_request_speaker(p_room uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public AS $fn$
DECLARE last_request timestamptz;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.spaces_rooms r JOIN public.spaces_participants p
 ON p.room_id=r.id WHERE r.id=p_room AND r.status='live' AND r.allow_requests
 AND p.user_id=(SELECT auth.uid()) AND p.role='listener' AND p.state='present'
 AND NOT p.muted)
 THEN RAISE EXCEPTION 'Not eligible to request a microphone' USING ERRCODE='42501'; END IF;
 SELECT updated_at INTO last_request FROM public.spaces_speaker_requests WHERE room_id=p_room
 AND user_id=(SELECT auth.uid());
 IF last_request IS NOT NULL AND last_request>now()-interval '1 minute' THEN
 RAISE EXCEPTION 'Please wait before requesting again' USING ERRCODE='22023'; END IF;
 INSERT INTO public.spaces_speaker_requests(room_id,user_id) VALUES(p_room,(SELECT auth.uid()))
 ON CONFLICT(room_id,user_id) DO UPDATE SET status='pending',updated_at=now();
 RETURN true;
END $fn$;
REVOKE ALL ON FUNCTION public.spaces_request_speaker(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.spaces_request_speaker(uuid) TO authenticated;

-- ---------------------------------------------------------------------------
-- Realtime for chat and gift feeds (RLS still applies to subscribers)
-- ---------------------------------------------------------------------------
DO $realtime$
DECLARE
  v_table text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_publication
             WHERE pubname = 'supabase_realtime') THEN
    FOREACH v_table IN ARRAY ARRAY['spaces_chat_messages', 'gift_events',
                                   'spaces_rooms', 'spaces_participants']
    LOOP
      IF NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_publication_tables
        WHERE pubname = 'supabase_realtime'
          AND schemaname = 'public' AND tablename = v_table
      ) THEN
        EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I',
                       v_table);
      END IF;
    END LOOP;
  END IF;
END $realtime$;

-- ---------------------------------------------------------------------------
-- Final self-check: refuse to commit a half-applied v4
-- ---------------------------------------------------------------------------
DO $verify$
BEGIN
  IF (SELECT count(*) FROM public.gift_catalogue
      WHERE id IN ('rose-dome', 'heart', 'crown', 'diamond', 'rocket',
                   'coin-shower', 'rosa-nebula', 'lion',
                   'queen-universe')) <> 9 THEN
    RAISE EXCEPTION 'Gift catalogue seed incomplete';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.spaces_platform_settings
                 WHERE key = 'gifts_enabled') THEN
    RAISE EXCEPTION 'Platform gifts setting missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'space-covers') THEN
    RAISE EXCEPTION 'space-covers bucket missing';
  END IF;
END $verify$;

COMMIT;

-- Refresh PostgREST's schema cache so the new tables/RPCs are callable
-- immediately instead of after the next restart.
NOTIFY pgrst, 'reload schema';
