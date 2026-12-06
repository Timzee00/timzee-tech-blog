-- Return distinct direct-message peers without downloading message history.
-- SECURITY INVOKER is intentional: the caller's direct_messages grants and RLS,
-- including chat_personal_clear_visibility, remain authoritative.
-- UUID keyset paging keeps each RPC response bounded as inboxes grow.
create or replace function public.get_my_direct_message_partners(
  p_before uuid,
  p_limit integer
)
returns table(partner_id uuid)
language sql
stable
security invoker
set search_path = ''
as $function$
  select candidates.partner_id
  from (
    select dm.recipient_id as partner_id
    from public.direct_messages as dm
    where dm.sender_id = (select auth.uid())
      and dm.recipient_id is not null

    union

    select dm.sender_id as partner_id
    from public.direct_messages as dm
    where dm.recipient_id = (select auth.uid())
      and dm.recipient_id is not null
      and dm.sender_id is not null
  ) as candidates
  where candidates.partner_id <> (select auth.uid())
    and (p_before is null or candidates.partner_id < p_before)
  order by candidates.partner_id desc
  limit least(greatest(coalesce(p_limit, 500), 1), 1000)
$function$;

revoke all on function public.get_my_direct_message_partners(uuid, integer) from public, anon;
grant execute on function public.get_my_direct_message_partners(uuid, integer) to authenticated;
