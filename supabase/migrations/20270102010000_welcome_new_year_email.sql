-- Welcome email on join + seasonal (Happy New Year) greeting campaign.
-- Safety: campaign controls default DISABLED; preparer is dry-run by default;
-- only community_digest opt-ins, suppressed addresses excluded, idempotent
-- per user per year, hard cap. Worker still requires EMAIL_DELIVERY_ENABLED.
begin;
alter table private.email_jobs drop constraint if exists email_jobs_template_check;
alter table private.email_jobs add constraint email_jobs_template_check check (template in (
 'contact_received','support_received','advertising_received','message_digest',
 'mention_digest','marketplace_alerts','community_digest',
 'support_status','advertising_status','verification_status','report_status',
 'inactivity_reminder','identity_update','welcome','new_year_greeting'
));

-- Welcome: enqueue once when a profile with an email is created.
create or replace function private.enqueue_welcome_email()
returns trigger language plpgsql security definer
set search_path to pg_catalog, private as $$
begin
  if nullif(trim(coalesce(new.email,'')),'') is null then return new; end if;
  insert into private.email_jobs(event_key,template,recipient_email,payload)
  values ('welcome:'||new.id::text,'welcome',lower(trim(new.email)),
    jsonb_build_object('user_id',new.id::text,'name',left(coalesce(new.display_name,''),120),'platform','blipmood'))
  on conflict (event_key) do nothing;
  return new;
end $$;
revoke all on function private.enqueue_welcome_email() from public,anon,authenticated;
drop trigger if exists enqueue_welcome_email on public.profiles;
create trigger enqueue_welcome_email after insert on public.profiles
for each row execute function private.enqueue_welcome_email();

-- Seasonal campaign controls (owner pause switch), disabled by default.
create table if not exists private.seasonal_email_controls(
  singleton boolean primary key default true check(singleton),
  enabled boolean not null default false,
  daily_cap integer not null default 50 check(daily_cap between 1 and 250),
  updated_at timestamptz not null default now()
);
insert into private.seasonal_email_controls(singleton) values(true) on conflict do nothing;
alter table private.seasonal_email_controls enable row level security;
revoke all on private.seasonal_email_controls from public,anon,authenticated;
grant select,update on private.seasonal_email_controls to service_role;

-- Dry-run counts eligible recipients; live run enqueues only when enabled.
create or replace function public.prepare_new_year_greetings(
  p_year integer default 2027, p_dry_run boolean default true, p_limit integer default 50)
returns jsonb language plpgsql security definer
set search_path to pg_catalog, public, private as $$
declare eligible integer; queued integer := 0; cap integer; is_enabled boolean;
begin
  select enabled, daily_cap into is_enabled, cap from private.seasonal_email_controls where singleton;
  select count(*) into eligible
  from public.profiles pr
  join public.email_notification_preferences pref
    on pref.user_id = pr.id and pref.community_digest = true
  where nullif(trim(coalesce(pr.email,'')),'') is not null
    and coalesce(pr.account_status,'active') = 'active'
    and not exists (select 1 from private.email_suppressions s
                    where s.email = lower(trim(pr.email)))
    and not exists (select 1 from private.email_jobs j
                    where j.event_key = 'new_year:'||p_year::text||':'||pr.id::text);
  if not p_dry_run then
    if not coalesce(is_enabled,false) then
      return jsonb_build_object('eligible',eligible,'queued',0,'enabled',false,
        'note','Campaign paused in seasonal_email_controls');
    end if;
    insert into private.email_jobs(event_key,template,recipient_email,payload)
    select 'new_year:'||p_year::text||':'||pr.id::text,'new_year_greeting',
           lower(trim(pr.email)),
           jsonb_build_object('user_id',pr.id::text,'name',left(coalesce(pr.display_name,''),120),
                              'platform','blipmood','year',p_year)
    from public.profiles pr
    join public.email_notification_preferences pref
      on pref.user_id = pr.id and pref.community_digest = true
    where nullif(trim(coalesce(pr.email,'')),'') is not null
      and coalesce(pr.account_status,'active') = 'active'
      and not exists (select 1 from private.email_suppressions s
                      where s.email = lower(trim(pr.email)))
    order by pr.created_at
    limit least(greatest(p_limit,1), cap, 250)
    on conflict (event_key) do nothing;
    get diagnostics queued = row_count;
  end if;
  return jsonb_build_object('eligible',eligible,'queued',queued,
    'enabled',coalesce(is_enabled,false),'dry_run',p_dry_run,'year',p_year);
end $$;
revoke all on function public.prepare_new_year_greetings(integer,boolean,integer)
  from public,anon,authenticated;
grant execute on function public.prepare_new_year_greetings(integer,boolean,integer)
  to service_role;

create or replace function public.seasonal_email_stats()
returns jsonb language sql security definer
set search_path to pg_catalog, private as $$
  select jsonb_build_object(
    'enabled',(select enabled from private.seasonal_email_controls where singleton),
    'welcome', (select jsonb_object_agg(status,c) from
      (select status,count(*) c from private.email_jobs where template='welcome' group by status) w),
    'new_year', (select jsonb_object_agg(status,c) from
      (select status,count(*) c from private.email_jobs where template='new_year_greeting' group by status) n))
$$;
revoke all on function public.seasonal_email_stats() from public,anon,authenticated;
grant execute on function public.seasonal_email_stats() to service_role;

create or replace function public.set_seasonal_email_enabled(p_enabled boolean)
returns boolean language plpgsql security definer
set search_path to pg_catalog, private as $$
begin
  update private.seasonal_email_controls
  set enabled=p_enabled, updated_at=now() where singleton;
  return p_enabled;
end $$;
revoke all on function public.set_seasonal_email_enabled(boolean) from public,anon,authenticated;
grant execute on function public.set_seasonal_email_enabled(boolean) to service_role;

create or replace function public.queue_test_email(
  p_template text, p_email text, p_user_id uuid, p_year integer default 2027)
returns boolean language plpgsql security definer
set search_path to pg_catalog, private as $$
begin
  if p_template not in ('welcome','new_year_greeting') then return false; end if;
  insert into private.email_jobs(event_key,template,recipient_email,payload)
  values ('test:'||p_template||':'||p_user_id::text||':'||extract(epoch from now())::bigint::text,
    p_template, lower(trim(p_email)),
    jsonb_build_object('user_id',p_user_id::text,'name','Timzee','platform','blipmood','year',p_year,'test',true));
  return true;
end $$;
revoke all on function public.queue_test_email(text,text,uuid,integer) from public,anon,authenticated;
grant execute on function public.queue_test_email(text,text,uuid,integer) to service_role;
commit;
