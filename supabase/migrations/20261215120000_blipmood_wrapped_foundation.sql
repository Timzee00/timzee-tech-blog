-- Blipmood Wrapped foundation
-- Additive only: private daily aggregates and immutable yearly snapshots.
-- First public edition: 2026 recap released 15 December 2027 (Africa/Lagos).

create schema if not exists private;

create table if not exists private.blipmood_wrap_activity_daily (
  user_id uuid not null references auth.users(id) on delete cascade,
  activity_date date not null,
  metric text not null check (metric in (
    'posts_published','videos_published','stories_published',
    'comments_written','community_threads_created',
    'likes_given','likes_received','followers_gained',
    'video_watch_seconds','content_completions'
  )),
  dimension text,
  amount bigint not null default 0 check (amount >= 0),
  updated_at timestamptz not null default now(),
  primary key (user_id, activity_date, metric, dimension)
);

create index if not exists blipmood_wrap_daily_year_idx
  on private.blipmood_wrap_activity_daily (activity_date, user_id);

revoke all on private.blipmood_wrap_activity_daily from public, anon, authenticated;

create table if not exists private.blipmood_yearly_wraps (
  user_id uuid not null references auth.users(id) on delete cascade,
  wrap_year integer not null check (wrap_year between 2026 and 2100),
  payload jsonb not null default '{}'::jsonb,
  coverage_start date,
  coverage_end date,
  generated_at timestamptz not null default now(),
  published_at timestamptz,
  primary key (user_id, wrap_year)
);

revoke all on private.blipmood_yearly_wraps from public, anon, authenticated;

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
    'video_watch_seconds','content_completions'
  ) then return; end if;

  insert into private.blipmood_wrap_activity_daily
    (user_id, activity_date, metric, dimension, amount, updated_at)
  values (
    p_user_id,
    (coalesce(p_occurred_at, now()) at time zone 'Africa/Lagos')::date,
    p_metric,
    nullif(left(coalesce(p_dimension, ''), 80), ''),
    p_amount,
    now()
  )
  on conflict (user_id, activity_date, metric, dimension)
  do update set
    amount = private.blipmood_wrap_activity_daily.amount + excluded.amount,
    updated_at = now();
end;
$$;

revoke all on function private.record_blipmood_wrap_activity(uuid,text,bigint,timestamptz,text) from public, anon, authenticated;

create or replace function private.capture_blipmood_wrap_activity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid;
  v_amount bigint;
  v_metric text;
  v_video public.videos%rowtype;
  v_delta integer;
  v_tag text;
begin
  if tg_table_name = 'posts' then
    if coalesce(new.status, 'published') in ('published','approved','active') then
      perform private.record_blipmood_wrap_activity(new.author_id,'posts_published',1,new.created_at);
    end if;
  elsif tg_table_name = 'videos' then
    if coalesce(new.is_public, true) then
      perform private.record_blipmood_wrap_activity(new.user_id,'videos_published',1,new.created_at);
    end if;
  elsif tg_table_name = 'stories' then
    perform private.record_blipmood_wrap_activity(new.user_id,'stories_published',1,new.created_at);
  elsif tg_table_name = 'comments' then
    if coalesce(new.status,'published') in ('published','approved','active') then
      perform private.record_blipmood_wrap_activity(new.author_id,'comments_written',1,new.created_at);
    end if;
  elsif tg_table_name = 'community_threads' then
    if coalesce(new.status,'published') in ('published','approved','active') then
      perform private.record_blipmood_wrap_activity(new.author_id,'community_threads_created',1,new.created_at);
    end if;
  elsif tg_table_name = 'post_likes' then
    perform private.record_blipmood_wrap_activity(new.user_id,'likes_given',1,new.created_at);
    select p.author_id into v_owner from public.posts p where p.id = new.post_id;
    if v_owner is not null then
      perform private.record_blipmood_wrap_activity(v_owner,'likes_received',1,new.created_at);
    end if;
  elsif tg_table_name = 'follows' then
    if new.target_type in ('profile','user') then
      perform private.record_blipmood_wrap_activity(
        case when exists(select 1 from public.profiles p where p.id::text = new.target_id)
          then (select p.id from public.profiles p where p.id::text = new.target_id limit 1)
          else null end,
        'followers_gained',1,new.created_at
      );
    end if;
  elsif tg_table_name = 'video_watch_signals' then
    select v.* into v_video from public.videos v where v.id = new.video_id;
    v_delta := greatest(coalesce(new.watch_seconds,0) - case when tg_op = 'UPDATE' then coalesce(old.watch_seconds,0) else 0 end,0);
    if v_delta > 0 then
      perform private.record_blipmood_wrap_activity(new.user_id,'video_watch_seconds',v_delta,new.last_watched_at);
    end if;
    if coalesce(new.completion_count,0) > 0 then
      perform private.record_blipmood_wrap_activity(
        new.user_id,'content_completions',
        greatest(coalesce(new.completion_count,0) - case when tg_op = 'UPDATE' then coalesce(old.completion_count,0) else 0 end,0),
        new.last_watched_at
      );
    end if;
    if v_video.id is not null and coalesce(array_length(v_video.tags,1),0) > 0 then
      foreach v_tag in array v_video.tags loop
        if length(trim(v_tag)) between 2 and 48 then
          perform private.record_blipmood_wrap_activity(new.user_id,'content_completions',0,new.last_watched_at,lower(trim(v_tag)));
        end if;
      end loop;
    end if;
  end if;
  return new;
end;
$$;

revoke all on function private.capture_blipmood_wrap_activity() from public, anon, authenticated;

drop trigger if exists blipmood_wrap_posts_capture on public.posts;
create trigger blipmood_wrap_posts_capture after insert on public.posts
for each row execute function private.capture_blipmood_wrap_activity();

drop trigger if exists blipmood_wrap_videos_capture on public.videos;
create trigger blipmood_wrap_videos_capture after insert on public.videos
for each row execute function private.capture_blipmood_wrap_activity();

drop trigger if exists blipmood_wrap_stories_capture on public.stories;
create trigger blipmood_wrap_stories_capture after insert on public.stories
for each row execute function private.capture_blipmood_wrap_activity();

drop trigger if exists blipmood_wrap_comments_capture on public.comments;
create trigger blipmood_wrap_comments_capture after insert on public.comments
for each row execute function private.capture_blipmood_wrap_activity();

drop trigger if exists blipmood_wrap_community_threads_capture on public.community_threads;
create trigger blipmood_wrap_community_threads_capture after insert on public.community_threads
for each row execute function private.capture_blipmood_wrap_activity();

drop trigger if exists blipmood_wrap_likes_capture on public.post_likes;
create trigger blipmood_wrap_likes_capture after insert on public.post_likes
for each row execute function private.capture_blipmood_wrap_activity();

drop trigger if exists blipmood_wrap_follows_capture on public.follows;
create trigger blipmood_wrap_follows_capture after insert on public.follows
for each row execute function private.capture_blipmood_wrap_activity();

drop trigger if exists blipmood_wrap_watch_capture on public.video_watch_signals;
create trigger blipmood_wrap_watch_capture after insert or update of watch_seconds, completion_count on public.video_watch_signals
for each row execute function private.capture_blipmood_wrap_activity();

-- Backfill durable 2026 history that still exists. Expired Stories and pruned
-- watch/profile-visit events are intentionally not reconstructed or guessed.
insert into private.blipmood_wrap_activity_daily(user_id,activity_date,metric,dimension,amount)
select user_id, (created_at at time zone 'Africa/Lagos')::date, metric, null, count(*)
from (
  select author_id as user_id, created_at, 'posts_published'::text as metric
  from public.posts where coalesce(status,'published') in ('published','approved','active') and author_id is not null
  union all
  select user_id, created_at, 'videos_published' from public.videos where coalesce(is_public,true) and user_id is not null
  union all
  select user_id, created_at, 'stories_published' from public.stories where user_id is not null
  union all
  select author_id, created_at, 'comments_written' from public.comments where coalesce(status,'published') in ('published','approved','active') and author_id is not null
  union all
  select author_id, created_at, 'community_threads_created' from public.community_threads where coalesce(status,'published') in ('published','approved','active') and author_id is not null
  union all
  select user_id, created_at, 'likes_given' from public.post_likes where user_id is not null
  union all
  select p.author_id, l.created_at, 'likes_received' from public.post_likes l join public.posts p on p.id=l.post_id where p.author_id is not null
) source
where created_at >= timestamptz '2026-01-01 00:00:00+01'
  and created_at < timestamptz '2027-01-01 00:00:00+01'
group by user_id,(created_at at time zone 'Africa/Lagos')::date,metric
on conflict (user_id,activity_date,metric,dimension) do nothing;

-- Backfill video watch totals that have not yet been pruned.
insert into private.blipmood_wrap_activity_daily(user_id,activity_date,metric,dimension,amount)
select user_id, watched_on, 'video_watch_seconds', null, sum(watch_seconds)::bigint
from public.video_watch_signals
where watched_on >= date '2026-01-01' and watched_on < date '2027-01-01'
group by user_id,watched_on
on conflict (user_id,activity_date,metric,dimension) do nothing;

create or replace function public.get_my_blipmood_wrapped(p_year integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_result jsonb;
begin
  if v_user is null then
    raise exception 'Authentication required' using errcode='42501';
  end if;
  if p_year < 2026 or p_year > extract(year from now())::integer then
    raise exception 'Invalid Wrapped year' using errcode='22023';
  end if;
  if now() < make_timestamptz(p_year + 1,12,15,0,0,0,'Africa/Lagos') then
    raise exception 'This Wrapped edition is not available yet' using errcode='P0001';
  end if;

  select payload into v_result
  from private.blipmood_yearly_wraps
  where user_id=v_user and wrap_year=p_year and published_at is not null;

  if v_result is null then
    raise exception 'Your Wrapped is being prepared' using errcode='P0001';
  end if;
  return v_result;
end;
$$;

revoke all on function public.get_my_blipmood_wrapped(integer) from public, anon;
grant execute on function public.get_my_blipmood_wrapped(integer) to authenticated;

create or replace function private.generate_blipmood_wrapped(p_year integer)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer := 0;
  v_start date := make_date(p_year,1,1);
  v_end date := make_date(p_year+1,1,1);
  v_release timestamptz := make_timestamptz(p_year+1,12,15,0,0,0,'Africa/Lagos');
begin
  if p_year < 2026 or p_year > extract(year from now())::integer then
    raise exception 'Invalid Wrapped year';
  end if;
  if now() < v_release then return 0; end if;

  insert into private.blipmood_yearly_wraps(user_id,wrap_year,payload,coverage_start,coverage_end,generated_at,published_at)
  select a.user_id,p_year,
    jsonb_build_object(
      'year',p_year,
      'metrics',jsonb_object_agg(a.metric,a.total),
      'active_days',count(distinct a.activity_date),
      'coverage_start',min(a.activity_date),
      'coverage_end',max(a.activity_date),
      'generated_at',now()
    ),
    min(a.activity_date),max(a.activity_date),now(),now()
  from (
    select user_id,activity_date,metric,sum(amount)::bigint as total
    from private.blipmood_wrap_activity_daily
    where activity_date>=v_start and activity_date<v_end
    group by user_id,activity_date,metric
  ) a
  group by a.user_id
  on conflict(user_id,wrap_year) do update set
    payload=excluded.payload,
    coverage_start=excluded.coverage_start,
    coverage_end=excluded.coverage_end,
    generated_at=now(),
    published_at=coalesce(private.blipmood_yearly_wraps.published_at,now());

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function private.generate_blipmood_wrapped(integer) from public, anon, authenticated;

do $$
begin
  if exists(select 1 from pg_extension where extname='pg_cron') then
    if not exists(select 1 from cron.job where jobname='blipmood-wrapped-annual-generation') then
      perform cron.schedule(
        'blipmood-wrapped-annual-generation',
        '0 8 15 12 *',
        $job$select private.generate_blipmood_wrapped(extract(year from now() at time zone 'Africa/Lagos')::integer - 1);$job$
      );
    end if;
  end if;
end;
$$;
