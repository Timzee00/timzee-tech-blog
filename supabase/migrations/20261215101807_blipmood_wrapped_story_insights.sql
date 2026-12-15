-- Add annual streak, peak month and preferred format to the personal snapshot.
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
  select u.user_id,p_year,
    jsonb_build_object(
      'year',p_year,
      'metrics',(
        select coalesce(jsonb_object_agg(m.metric,m.total),'{}'::jsonb)
        from (
          select d.metric,sum(d.amount)::bigint as total
          from private.blipmood_wrap_activity_daily d
          where d.user_id=u.user_id and d.activity_date>=v_start and d.activity_date<v_end
            and d.metric<>'interest_signal'
          group by d.metric
        ) m
      ),
      'top_interests',coalesce((
        select jsonb_agg(jsonb_build_object('topic',interest.dimension,'watch_seconds',interest.total) order by interest.total desc)
        from (
          select d.dimension,sum(d.amount)::bigint as total
          from private.blipmood_wrap_activity_daily d
          where d.user_id=u.user_id and d.metric='interest_signal'
            and d.activity_date>=v_start and d.activity_date<v_end and d.dimension<>''
          group by d.dimension order by total desc limit 5
        ) interest
      ),'[]'::jsonb),
      'active_days',(select count(distinct d.activity_date) from private.blipmood_wrap_activity_daily d where d.user_id=u.user_id and d.activity_date>=v_start and d.activity_date<v_end),
      'longest_streak',coalesce((
        select max(streak_length) from (
          select count(*)::integer as streak_length
          from (
            select activity_date,activity_date-(row_number() over(order by activity_date))::integer as streak_group
            from (select distinct d.activity_date from private.blipmood_wrap_activity_daily d where d.user_id=u.user_id and d.activity_date>=v_start and d.activity_date<v_end) active_dates
          ) grouped_days
          group by streak_group
        ) streaks
      ),0),
      'most_active_month',(
        select to_char(month_start,'FMMonth')
        from (
          select date_trunc('month',d.activity_date)::date as month_start,sum(d.amount)::bigint as activity_total
          from private.blipmood_wrap_activity_daily d
          where d.user_id=u.user_id and d.activity_date>=v_start and d.activity_date<v_end
            and d.metric not in ('interest_signal','video_watch_seconds')
          group by 1 order by activity_total desc,month_start asc limit 1
        ) month_rank
      ),
      'favorite_format',(
        select format_name from (values
          ('Posts',(select coalesce(sum(d.amount),0) from private.blipmood_wrap_activity_daily d where d.user_id=u.user_id and d.metric='posts_published' and d.activity_date>=v_start and d.activity_date<v_end)),
          ('Videos',(select coalesce(sum(d.amount),0) from private.blipmood_wrap_activity_daily d where d.user_id=u.user_id and d.metric='videos_published' and d.activity_date>=v_start and d.activity_date<v_end)),
          ('Stories',(select coalesce(sum(d.amount),0) from private.blipmood_wrap_activity_daily d where d.user_id=u.user_id and d.metric='stories_published' and d.activity_date>=v_start and d.activity_date<v_end))
        ) formats(format_name,format_total) where format_total>0 order by format_total desc,format_name asc limit 1
      ),
      'coverage_start',(select min(d.activity_date) from private.blipmood_wrap_activity_daily d where d.user_id=u.user_id and d.activity_date>=v_start and d.activity_date<v_end),
      'coverage_end',(select max(d.activity_date) from private.blipmood_wrap_activity_daily d where d.user_id=u.user_id and d.activity_date>=v_start and d.activity_date<v_end),
      'generated_at',now()
    ),
    (select min(d.activity_date) from private.blipmood_wrap_activity_daily d where d.user_id=u.user_id and d.activity_date>=v_start and d.activity_date<v_end),
    (select max(d.activity_date) from private.blipmood_wrap_activity_daily d where d.user_id=u.user_id and d.activity_date>=v_start and d.activity_date<v_end),
    now(),now()
  from (select distinct user_id from private.blipmood_wrap_activity_daily where activity_date>=v_start and activity_date<v_end) u
  on conflict(user_id,wrap_year) do update set
    payload=excluded.payload,coverage_start=excluded.coverage_start,
    coverage_end=excluded.coverage_end,generated_at=now(),
    published_at=coalesce(private.blipmood_yearly_wraps.published_at,now());
  get diagnostics v_count=row_count;
  return v_count;
end;
$$;
revoke all on function private.generate_blipmood_wrapped(integer) from public,anon,authenticated;
