-- The existing follow model stores creator follows as target_type='author'.
create or replace function private.capture_blipmood_wrap_activity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid;
  v_video public.videos%rowtype;
  v_delta integer;
  v_tag text;
begin
  if tg_table_name='posts' then
    if coalesce(new.status,'published') in ('published','approved','active')
       and (tg_op='INSERT' or coalesce(old.status,'') not in ('published','approved','active')) then
      perform private.record_blipmood_wrap_activity(new.author_id,'posts_published',1,new.created_at);
    end if;
  elsif tg_table_name='videos' then
    if coalesce(new.is_public,true) and (tg_op='INSERT' or not coalesce(old.is_public,false)) then
      perform private.record_blipmood_wrap_activity(new.user_id,'videos_published',1,new.created_at);
    end if;
  elsif tg_table_name='stories' then
    perform private.record_blipmood_wrap_activity(new.user_id,'stories_published',1,new.created_at);
  elsif tg_table_name='comments' then
    if coalesce(new.status,'published') in ('published','approved','active')
       and (tg_op='INSERT' or coalesce(old.status,'') not in ('published','approved','active')) then
      perform private.record_blipmood_wrap_activity(new.author_id,'comments_written',1,new.created_at);
    end if;
  elsif tg_table_name='community_threads' then
    if coalesce(new.status,'published') in ('published','approved','active')
       and (tg_op='INSERT' or coalesce(old.status,'') not in ('published','approved','active')) then
      perform private.record_blipmood_wrap_activity(new.author_id,'community_threads_created',1,new.created_at);
    end if;
  elsif tg_table_name='post_likes' then
    perform private.record_blipmood_wrap_activity(new.user_id,'likes_given',1,new.created_at);
    select p.author_id into v_owner from public.posts p where p.id=new.post_id;
    if v_owner is not null then
      perform private.record_blipmood_wrap_activity(v_owner,'likes_received',1,new.created_at);
    end if;
  elsif tg_table_name='follows' then
    if new.target_type='author' then
      select p.id into v_owner from public.profiles p where p.id::text=new.target_id limit 1;
      if v_owner is not null then
        perform private.record_blipmood_wrap_activity(v_owner,'followers_gained',1,new.created_at);
      end if;
    end if;
  elsif tg_table_name='video_watch_signals' then
    select v.* into v_video from public.videos v where v.id=new.video_id;
    v_delta:=greatest(coalesce(new.watch_seconds,0)-case when tg_op='UPDATE' then coalesce(old.watch_seconds,0) else 0 end,0);
    if v_delta>0 then
      perform private.record_blipmood_wrap_activity(new.user_id,'video_watch_seconds',v_delta,new.last_watched_at);
      if v_video.id is not null then
        if nullif(trim(v_video.category),'') is not null then
          perform private.record_blipmood_wrap_activity(new.user_id,'interest_signal',v_delta,new.last_watched_at,lower(trim(v_video.category)));
        end if;
        if coalesce(array_length(v_video.tags,1),0)>0 then
          foreach v_tag in array v_video.tags loop
            if length(trim(v_tag)) between 2 and 48 then
              perform private.record_blipmood_wrap_activity(new.user_id,'interest_signal',v_delta,new.last_watched_at,lower(trim(v_tag)));
            end if;
          end loop;
        end if;
      end if;
    end if;
    v_delta:=greatest(coalesce(new.completion_count,0)-case when tg_op='UPDATE' then coalesce(old.completion_count,0) else 0 end,0);
    if v_delta>0 then
      perform private.record_blipmood_wrap_activity(new.user_id,'content_completions',v_delta,new.last_watched_at);
    end if;
  end if;
  return new;
end;
$$;

insert into private.blipmood_wrap_activity_daily(user_id,activity_date,metric,dimension,amount)
select p.id,(f.created_at at time zone 'Africa/Lagos')::date,'followers_gained','',count(*)::bigint
from public.follows f
join public.profiles p on p.id::text=f.target_id
join auth.users u on u.id=p.id
where f.target_type='author'
  and f.created_at>=timestamptz '2026-01-01 00:00:00+01'
  and f.created_at<timestamptz '2027-01-01 00:00:00+01'
group by p.id,(f.created_at at time zone 'Africa/Lagos')::date
on conflict(user_id,activity_date,metric,dimension) do nothing;

revoke all on function private.capture_blipmood_wrap_activity() from public,anon,authenticated;
