-- Capture lightweight, topic-level watch interest signals for Wrapped.
alter table private.blipmood_wrap_activity_daily
  drop constraint if exists blipmood_wrap_activity_daily_metric_check;
alter table private.blipmood_wrap_activity_daily
  add constraint blipmood_wrap_activity_daily_metric_check
  check (metric in (
    'posts_published','videos_published','stories_published',
    'comments_written','community_threads_created',
    'likes_given','likes_received','followers_gained',
    'video_watch_seconds','content_completions','interest_signal'
  ));

create or replace function private.record_blipmood_wrap_activity(
  p_user_id uuid,
  p_metric text,
  p_amount bigint default 1,
  p_occurred_at timestamptz default now(),
  p_dimension text default null
) returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_user_id is null or p_amount is null or p_amount <= 0 then return; end if;
  if p_metric not in (
    'posts_published','videos_published','stories_published',
    'comments_written','community_threads_created',
    'likes_given','likes_received','followers_gained',
    'video_watch_seconds','content_completions','interest_signal'
  ) then return; end if;

  insert into private.blipmood_wrap_activity_daily
    (user_id,activity_date,metric,dimension,amount,updated_at)
  values (
    p_user_id,
    (coalesce(p_occurred_at,now()) at time zone 'Africa/Lagos')::date,
    p_metric,
    coalesce(nullif(left(coalesce(p_dimension,''),80),''),''),
    p_amount,
    now()
  )
  on conflict(user_id,activity_date,metric,dimension)
  do update set amount=private.blipmood_wrap_activity_daily.amount+excluded.amount,updated_at=now();
end;
$$;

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
    if coalesce(new.status,'published') in ('published','approved','active') then
      perform private.record_blipmood_wrap_activity(new.author_id,'posts_published',1,new.created_at);
    end if;
  elsif tg_table_name='videos' then
    if coalesce(new.is_public,true) then
      perform private.record_blipmood_wrap_activity(new.user_id,'videos_published',1,new.created_at);
    end if;
  elsif tg_table_name='stories' then
    perform private.record_blipmood_wrap_activity(new.user_id,'stories_published',1,new.created_at);
  elsif tg_table_name='comments' then
    if coalesce(new.status,'published') in ('published','approved','active') then
      perform private.record_blipmood_wrap_activity(new.author_id,'comments_written',1,new.created_at);
    end if;
  elsif tg_table_name='community_threads' then
    if coalesce(new.status,'published') in ('published','approved','active') then
      perform private.record_blipmood_wrap_activity(new.author_id,'community_threads_created',1,new.created_at);
    end if;
  elsif tg_table_name='post_likes' then
    perform private.record_blipmood_wrap_activity(new.user_id,'likes_given',1,new.created_at);
    select p.author_id into v_owner from public.posts p where p.id=new.post_id;
    if v_owner is not null then
      perform private.record_blipmood_wrap_activity(v_owner,'likes_received',1,new.created_at);
    end if;
  elsif tg_table_name='follows' then
    if new.target_type in ('profile','user') then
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

create or replace function private.generate_blipmood_wrapped(p_year integer)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer:=0;
  v_start date:=make_date(p_year,1,1);
  v_end date:=make_date(p_year+1,1,1);
  v_release timestamptz:=make_timestamptz(p_year+1,12,15,0,0,0,'Africa/Lagos');
begin
  if p_year<2026 or p_year>extract(year from now())::integer then raise exception 'Invalid Wrapped year'; end if;
  if now()<v_release then return 0; end if;

  insert into private.blipmood_yearly_wraps(user_id,wrap_year,payload,coverage_start,coverage_end,generated_at,published_at)
  select a.user_id,p_year,
    jsonb_build_object(
      'year',p_year,
      'metrics',jsonb_object_agg(a.metric,a.total),
      'top_interests',coalesce((
        select jsonb_agg(jsonb_build_object('topic',interest.dimension,'watch_seconds',interest.total) order by interest.total desc)
        from (
          select d.dimension,sum(d.amount)::bigint as total
          from private.blipmood_wrap_activity_daily d
          where d.user_id=a.user_id and d.metric='interest_signal'
            and d.activity_date>=v_start and d.activity_date<v_end and d.dimension<>''
          group by d.dimension order by total desc limit 5
        ) interest
      ),'[]'::jsonb),
      'active_days',count(distinct a.activity_date),
      'coverage_start',min(a.activity_date),
      'coverage_end',max(a.activity_date),
      'generated_at',now()
    ),
    min(a.activity_date),max(a.activity_date),now(),now()
  from (
    select user_id,activity_date,metric,sum(amount)::bigint as total
    from private.blipmood_wrap_activity_daily
    where activity_date>=v_start and activity_date<v_end and metric<>'interest_signal'
    group by user_id,activity_date,metric
  ) a
  group by a.user_id
  on conflict(user_id,wrap_year) do update set
    payload=excluded.payload,coverage_start=excluded.coverage_start,
    coverage_end=excluded.coverage_end,generated_at=now(),
    published_at=coalesce(private.blipmood_yearly_wraps.published_at,now());
  get diagnostics v_count=row_count;
  return v_count;
end;
$$;

revoke all on function private.record_blipmood_wrap_activity(uuid,text,bigint,timestamptz,text) from public,anon,authenticated;
revoke all on function private.capture_blipmood_wrap_activity() from public,anon,authenticated;
revoke all on function private.generate_blipmood_wrapped(integer) from public,anon,authenticated;
