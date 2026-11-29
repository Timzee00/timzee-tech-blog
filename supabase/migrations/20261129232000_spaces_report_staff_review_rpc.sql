-- Complete the founder-only Live Space report review path.
-- The review mutation and its moderation audit record must commit atomically.
CREATE OR REPLACE FUNCTION public.staff_review_space_report(
 p_actor uuid,p_report uuid,p_resolution text,p_reason text,p_request uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public
AS $space_review$
DECLARE
 v_role text;
 v_report public.spaces_reports%ROWTYPE;
 v_existing public.moderation_audit%ROWTYPE;
 v_audit_id bigint;
BEGIN
 IF current_setting('role',true) IS DISTINCT FROM 'service_role' THEN
  RAISE EXCEPTION 'Server-only Space report review' USING ERRCODE='42501';
 END IF;
 IF p_actor IS NULL OR p_report IS NULL OR p_request IS NULL
    OR p_resolution IS NULL OR p_resolution NOT IN ('resolved','dismissed')
    OR length(btrim(coalesce(p_reason,''))) NOT BETWEEN 20 AND 2000 THEN
  RAISE EXCEPTION 'A valid report, decision and review note are required' USING ERRCODE='22023';
 END IF;
 SELECT lower(coalesce(role,'user')) INTO v_role FROM public.profiles
 WHERE id=p_actor AND account_status='active' FOR SHARE;
 IF v_role IS NULL OR v_role NOT IN ('admin','super') THEN
  RAISE EXCEPTION 'Active administrator access required' USING ERRCODE='42501';
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_request::text,231449));
 SELECT * INTO v_existing FROM public.moderation_audit WHERE request_id=p_request LIMIT 1;
 IF FOUND THEN
  IF v_existing.moderator_id IS DISTINCT FROM p_actor
     OR v_existing.action IS DISTINCT FROM 'space_report_'||p_resolution
     OR v_existing.content_type IS DISTINCT FROM 'spaces_reports'
     OR v_existing.content_id IS DISTINCT FROM p_report::text
     OR v_existing.details->>'review_note' IS DISTINCT FROM btrim(p_reason) THEN
   RAISE EXCEPTION 'Request identifier was already used for another review' USING ERRCODE='23505';
  END IF;
  RETURN jsonb_build_object('ok',true,'replayed',true,'auditId',v_existing.id);
 END IF;
 SELECT * INTO v_report FROM public.spaces_reports WHERE id=p_report FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Space report not found' USING ERRCODE='P0002'; END IF;
 IF v_report.review_status IS DISTINCT FROM 'pending' THEN
  RAISE EXCEPTION 'Space report has already been reviewed' USING ERRCODE='23505';
 END IF;
 UPDATE public.spaces_reports
 SET review_status=p_resolution,reviewed_at=now(),reviewed_by=p_actor,review_note=btrim(p_reason)
 WHERE id=p_report AND review_status='pending';
 IF NOT FOUND THEN RAISE EXCEPTION 'Space report changed before review could be saved' USING ERRCODE='23505'; END IF;
 INSERT INTO public.moderation_audit
  (moderator_id,moderator_role,action,content_type,content_id,details,request_id)
 VALUES
  (p_actor,v_role,'space_report_'||p_resolution,'spaces_reports',p_report::text,
   jsonb_build_object('room_id',v_report.room_id,'review_note',btrim(p_reason),
     'resolution',p_resolution,'source','operations-inbox'),p_request)
 RETURNING id INTO v_audit_id;
 RETURN jsonb_build_object('ok',true,'replayed',false,'auditId',v_audit_id);
END
$space_review$;
REVOKE ALL ON FUNCTION public.staff_review_space_report(uuid,uuid,text,text,uuid)
 FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.staff_review_space_report(uuid,uuid,text,text,uuid) TO service_role;
COMMENT ON FUNCTION public.staff_review_space_report(uuid,uuid,text,text,uuid)
 IS 'Founder-only, atomic Live Space report review with an auditable, replay-safe decision.';
