-- Production hardening: story interactions inherit story audience/expiry, and
-- staff role checks use the authoritative active profile row only.
-- Approved by Timzee 2026-12-30. Idempotent; safe to re-run.
--
-- Revised against the live schema snapshot 2026-12-30:
--   profiles: 29 rows, role super=2 / user=18 / null=9, account_status active.
--   friendships: 9 accepted. stories.allow_public_comments exists.
--   Null-role active profiles keep story access (no role is required below);
--   has_role_secure only grants staff checks to super/admin/moderator/owner.
--   Auth users (39) exceed profiles (29): accounts without a profile row are
--   denied story interactions and staff checks until a profile exists.
--
-- IMPORTANT: the legacy live policies dropped below are permissive, and
-- permissive policies are OR-ed together. Leaving any of them in place would
-- defeat the audience/expiry checks in the replacement policies, so they must
-- be dropped by their exact live names in the same transaction.

BEGIN;

CREATE OR REPLACE FUNCTION public.has_role_secure(p_role text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = (SELECT auth.uid())
      AND p.account_status = 'active'
      AND (
        p.role = p_role
        -- Preserve staff hierarchy: super satisfies owner/admin/moderator
        -- checks, admin satisfies moderator checks.
        OR (p.role = 'super' AND p_role IN ('owner', 'admin', 'moderator'))
        OR (p.role = 'admin' AND p_role = 'moderator')
      )
  );
$$;
REVOKE ALL ON FUNCTION public.has_role_secure(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.has_role_secure(text) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.story_visible_secure(p_story_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.stories s
    JOIN public.profiles actor
      ON actor.id = (SELECT auth.uid())
     AND actor.account_status = 'active'
    WHERE s.id = p_story_id
      AND s.expires_at > now()
      -- Audience matches existing story helpers: public = any active
      -- profile; non-public = owner plus accepted friends only.
      AND (
        s.visibility = 'public'
        OR s.user_id = actor.id
        OR EXISTS (
          SELECT 1 FROM public.friendships f
          WHERE f.status = 'accepted'
            AND ((f.requester_id = actor.id AND f.addressee_id = s.user_id)
              OR (f.addressee_id = actor.id AND f.requester_id = s.user_id))
        )
      )
  );
$$;
REVOKE ALL ON FUNCTION public.story_visible_secure(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.story_visible_secure(uuid) TO authenticated;

ALTER TABLE public.story_likes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.story_saves ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.story_comments ENABLE ROW LEVEL SECURITY;

-- Legacy live permissive policies (exact names from live pg_policies).
DROP POLICY IF EXISTS story_likes_select_visible_story ON public.story_likes;
DROP POLICY IF EXISTS story_likes_insert_visible_story ON public.story_likes;
DROP POLICY IF EXISTS story_likes_insert ON public.story_likes;
DROP POLICY IF EXISTS story_comments_select ON public.story_comments;
DROP POLICY IF EXISTS story_comments_insert ON public.story_comments;
DROP POLICY IF EXISTS story_comments_select_visible_story ON public.story_comments;
DROP POLICY IF EXISTS story_comments_insert_visible_story ON public.story_comments;
DROP POLICY IF EXISTS story_saves_insert ON public.story_saves;
DROP POLICY IF EXISTS story_saves_insert_visible_story ON public.story_saves;

DROP POLICY IF EXISTS "Status likes viewable when visible" ON public.story_likes;
CREATE POLICY "Status likes viewable when visible" ON public.story_likes
  FOR SELECT TO authenticated
  USING (public.story_visible_secure(story_id));
DROP POLICY IF EXISTS "Like visible status" ON public.story_likes;
CREATE POLICY "Like visible status" ON public.story_likes
  FOR INSERT TO authenticated
  WITH CHECK (user_id = (SELECT auth.uid()) AND public.story_visible_secure(story_id));

DROP POLICY IF EXISTS "Save visible status" ON public.story_saves;
CREATE POLICY "Save visible status" ON public.story_saves
  FOR INSERT TO authenticated
  WITH CHECK (user_id = (SELECT auth.uid()) AND public.story_visible_secure(story_id));

DROP POLICY IF EXISTS "Status comments visible to audience" ON public.story_comments;
CREATE POLICY "Status comments visible to audience" ON public.story_comments
  FOR SELECT TO authenticated
  USING (
    public.story_visible_secure(story_id)
    AND (
      user_id = (SELECT auth.uid())
      OR EXISTS (
        SELECT 1 FROM public.stories s
        WHERE s.id = story_id
          AND (s.allow_public_comments OR s.user_id = (SELECT auth.uid()))
      )
    )
  );
DROP POLICY IF EXISTS "Comment on visible status" ON public.story_comments;
CREATE POLICY "Comment on visible status" ON public.story_comments
  FOR INSERT TO authenticated
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND public.story_visible_secure(story_id)
    AND EXISTS (
      SELECT 1 FROM public.stories s
      WHERE s.id = story_id
        AND (s.allow_public_comments OR s.user_id = (SELECT auth.uid()))
    )
  );

-- Verify after applying (expect only the replacement policies above plus
-- own-row delete/save-select policies; none of the legacy names):
--   SELECT tablename, policyname, cmd, roles, qual, with_check
--   FROM pg_policies
--   WHERE schemaname = 'public'
--     AND tablename IN ('story_likes', 'story_saves', 'story_comments')
--   ORDER BY tablename, cmd, policyname;

COMMIT;
