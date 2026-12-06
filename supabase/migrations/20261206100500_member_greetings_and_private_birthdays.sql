-- Member greeting preferences and private birthday data.
-- All greeting categories start disabled; no existing member is enrolled.
alter table public.email_notification_preferences
  add column if not exists seasonal_greetings boolean not null default false,
  add column if not exists birthday_greetings boolean not null default false;

alter table private.email_jobs
  drop constraint if exists email_jobs_template_check;
alter table private.email_jobs
  add constraint email_jobs_template_check check (template in (
    'contact_received','support_received','advertising_received','message_digest',
    'mention_digest','marketplace_alerts','community_digest',
    'support_status','advertising_status','verification_status','report_status',
    'inactivity_reminder','identity_update','seasonal_greeting','birthday_greeting'
  ));

alter table private.email_preference_audit
  drop constraint if exists email_preference_audit_category_check;
alter table private.email_preference_audit
  add constraint email_preference_audit_category_check
  check (category in (
    'message_digest','mention_digest','marketplace_alerts','community_digest',
    'inactivity_reminders','seasonal_greetings','birthday_greetings'
  ));

create or replace function private.audit_member_email_preferences()
returns trigger language plpgsql security definer
set search_path to pg_catalog,private
as $body$
declare pref text; before_flag boolean; after_flag boolean;
begin
  foreach pref in array array[
    'message_digest','mention_digest','marketplace_alerts','community_digest',
    'inactivity_reminders','seasonal_greetings','birthday_greetings'
  ] loop
    after_flag=coalesce((to_jsonb(new)->>pref)::boolean,false);
    if tg_op='INSERT' then before_flag=false;
    else before_flag=coalesce((to_jsonb(old)->>pref)::boolean,false); end if;
    if after_flag is distinct from before_flag then
      insert into private.email_preference_audit(user_id,category,enabled)
      values(new.user_id,pref,after_flag);
    end if;
  end loop;
  return new;
end $body$;

-- Store month and day only. The year is deliberately not collected.
create table if not exists private.member_birthdays (
  user_id uuid primary key references auth.users(id) on delete cascade,
  birth_month smallint not null check (birth_month between 1 and 12),
  birth_day smallint not null,
  updated_at timestamptz not null default now(),
  constraint member_birthdays_valid_day check (
    (birth_month in (1,3,5,7,8,10,12) and birth_day between 1 and 31)
    or (birth_month in (4,6,9,11) and birth_day between 1 and 30)
    or (birth_month=2 and birth_day between 1 and 29)
  )
);
create index if not exists member_birthdays_calendar_idx
  on private.member_birthdays(birth_month,birth_day,user_id);
alter table private.member_birthdays enable row level security;
revoke all on private.member_birthdays from public,anon,authenticated;
grant select,insert,update,delete on private.member_birthdays to service_role;

create table if not exists private.member_greeting_delivery_controls (
  singleton boolean primary key default true check(singleton),
  seasonal_enabled boolean not null default false,
  birthday_enabled boolean not null default false,
  updated_at timestamptz not null default now()
);
alter table private.member_greeting_delivery_controls enable row level security;
revoke all on private.member_greeting_delivery_controls from public,anon,authenticated;
grant select,insert,update on private.member_greeting_delivery_controls to service_role;
insert into private.member_greeting_delivery_controls(singleton,seasonal_enabled,birthday_enabled)
values(true,false,false) on conflict(singleton) do nothing;

create table if not exists private.member_greeting_campaigns (
  id uuid primary key default gen_random_uuid(),
  created_by uuid not null references auth.users(id) on delete restrict,
  subject text not null check(char_length(subject) between 3 and 120),
  body text not null check(char_length(body) between 10 and 3000),
  recipient_count integer not null default 0 check(recipient_count>=0),
  created_at timestamptz not null default now()
);
alter table private.member_greeting_campaigns enable row level security;
revoke all on private.member_greeting_campaigns from public,anon,authenticated;
grant select,insert on private.member_greeting_campaigns to service_role;

create or replace function public.get_my_birthday()
returns table(birth_month smallint,birth_day smallint)
language sql stable security definer
set search_path to pg_catalog,private
as $function$
  select b.birth_month,b.birth_day
  from private.member_birthdays b
  where b.user_id=(select auth.uid())
    and current_setting('request.jwt.claim.role',true)='authenticated'
$function$;
revoke all on function public.get_my_birthday() from public,anon;
grant execute on function public.get_my_birthday() to authenticated;

create or replace function public.set_my_birthday(p_month smallint,p_day smallint)
returns boolean
language plpgsql security definer
set search_path to pg_catalog,private,public
as $function$
declare uid uuid:=(select auth.uid());
begin
  if current_setting('request.jwt.claim.role',true) is distinct from 'authenticated'
     or uid is null then raise exception 'Sign in to manage birthday settings' using errcode='42501'; end if;
  if p_month is null and p_day is null then
    delete from private.member_birthdays where user_id=uid;
    return true;
  end if;
  if p_month is null or p_day is null
     or not ((p_month in (1,3,5,7,8,10,12) and p_day between 1 and 31)
       or (p_month in (4,6,9,11) and p_day between 1 and 30)
       or (p_month=2 and p_day between 1 and 29)) then
    raise exception 'Choose a valid month and day' using errcode='22023';
  end if;
  if not exists(select 1 from public.email_notification_preferences p
      where p.user_id=uid and p.birthday_greetings=true) then
    raise exception 'Turn on birthday greetings before saving your birthday' using errcode='42501';
  end if;
  insert into private.member_birthdays(user_id,birth_month,birth_day,updated_at)
  values(uid,p_month,p_day,now())
  on conflict(user_id) do update
    set birth_month=excluded.birth_month,birth_day=excluded.birth_day,updated_at=now();
  return true;
end $function$;
revoke all on function public.set_my_birthday(smallint,smallint) from public,anon;
grant execute on function public.set_my_birthday(smallint,smallint) to authenticated;

create or replace function private.cancel_disabled_member_greetings()
returns trigger language plpgsql security definer
set search_path to pg_catalog,private,public
as $body$
begin
  if tg_op='UPDATE' and old.birthday_greetings is true and new.birthday_greetings is false then
    delete from private.member_birthdays where user_id=new.user_id;
    update private.email_jobs j set status='suppressed',
      last_error='Member opted out of birthday greetings',lease_until=null,updated_at=now()
    where j.status='pending' and j.template='birthday_greeting'
      and j.payload->>'user_id'=new.user_id::text;
  end if;
  if tg_op='UPDATE' and old.seasonal_greetings is true and new.seasonal_greetings is false then
    update private.email_jobs j set status='suppressed',
      last_error='Member opted out of seasonal greetings',lease_until=null,updated_at=now()
    where j.status='pending' and j.template='seasonal_greeting'
      and j.payload->>'user_id'=new.user_id::text;
  end if;
  return new;
end $body$;
revoke all on function private.cancel_disabled_member_greetings() from public,anon,authenticated;
drop trigger if exists email_prefs_cancel_member_greetings on public.email_notification_preferences;
create trigger email_prefs_cancel_member_greetings
after update on public.email_notification_preferences
for each row execute function private.cancel_disabled_member_greetings();

create or replace function public.preview_seasonal_greeting_recipients()
returns integer language plpgsql stable security definer
set search_path to pg_catalog,private,public
as $function$
declare total integer;
begin
  if current_setting('request.jwt.claim.role',true) is distinct from 'service_role'
  then raise exception 'forbidden' using errcode='42501'; end if;
  select count(*)::integer into total
  from auth.users u
  join public.profiles p on p.id=u.id
  join public.email_notification_preferences pref on pref.user_id=u.id
  where pref.seasonal_greetings is true
    and u.email_confirmed_at is not null and u.deleted_at is null
    and coalesce(p.account_status,'active')='active'
    and nullif(trim(u.email),'') is not null
    and not exists(select 1 from private.email_suppressions s where s.email=lower(trim(u.email)));
  return coalesce(total,0);
end $function$;
revoke all on function public.preview_seasonal_greeting_recipients() from public,anon,authenticated;
grant execute on function public.preview_seasonal_greeting_recipients() to service_role;

create or replace function public.queue_seasonal_greeting_campaign(
  p_actor_id uuid,p_subject text,p_message text
) returns jsonb language plpgsql security definer
set search_path to pg_catalog,private,public
as $function$
declare campaign_id uuid:=gen_random_uuid(); queued integer:=0; enabled boolean;
begin
  if current_setting('request.jwt.claim.role',true) is distinct from 'service_role'
  then raise exception 'forbidden' using errcode='42501'; end if;
  if p_actor_id is null or char_length(trim(coalesce(p_subject,''))) not between 3 and 120
     or char_length(trim(coalesce(p_message,''))) not between 10 and 3000 then
    raise exception 'Subject must be 3–120 characters and message 10–3000 characters' using errcode='22023';
  end if;
  select seasonal_enabled into enabled from private.member_greeting_delivery_controls where singleton;
  if enabled is distinct from true then raise exception 'Seasonal greeting delivery is disabled' using errcode='55000'; end if;
  perform pg_advisory_xact_lock(hashtextextended('blipmood-seasonal-greeting-campaign',0));
  if exists(select 1 from private.member_greeting_campaigns
      where created_at>now()-interval '24 hours') then
    raise exception 'A seasonal greeting campaign was already queued in the last 24 hours'
      using errcode='54000';
  end if;

  insert into private.member_greeting_campaigns(id,created_by,subject,body)
  values(campaign_id,p_actor_id,trim(p_subject),trim(p_message));

  insert into private.email_jobs(event_key,template,recipient_email,payload)
  select 'seasonal-greeting:'||campaign_id::text||':'||u.id::text,
    'seasonal_greeting',lower(trim(u.email)),
    jsonb_build_object('user_id',u.id,'name',left(coalesce(nullif(p.display_name,''),nullif(p.username,''),split_part(u.email,'@',1)),80),
      'campaign_id',campaign_id,'subject',trim(p_subject),'message',trim(p_message))
  from auth.users u
  join public.profiles p on p.id=u.id
  join public.email_notification_preferences pref on pref.user_id=u.id
  where pref.seasonal_greetings is true
    and u.email_confirmed_at is not null and u.deleted_at is null
    and coalesce(p.account_status,'active')='active'
    and nullif(trim(u.email),'') is not null
    and not exists(select 1 from private.email_suppressions s where s.email=lower(trim(u.email)))
  on conflict(event_key) do nothing;
  get diagnostics queued=row_count;

  update private.member_greeting_campaigns set recipient_count=queued where id=campaign_id;
  return jsonb_build_object('campaign_id',campaign_id,'queued',queued);
end $function$;
revoke all on function public.queue_seasonal_greeting_campaign(uuid,text,text) from public,anon,authenticated;
grant execute on function public.queue_seasonal_greeting_campaign(uuid,text,text) to service_role;

create or replace function public.prepare_birthday_greetings(
  p_dry_run boolean default true,p_limit integer default 10
) returns jsonb language plpgsql security definer
set search_path to pg_catalog,private,public
as $function$
declare eligible integer:=0; enqueued integer:=0; dispatch boolean:=false;
        today_utc date:=(now() at time zone 'UTC')::date;
begin
  if current_setting('request.jwt.claim.role',true) is distinct from 'service_role'
  then raise exception 'forbidden' using errcode='42501'; end if;
  select birthday_enabled into dispatch from private.member_greeting_delivery_controls where singleton;
  select count(*)::integer into eligible
  from private.member_birthdays b
  join public.email_notification_preferences pref on pref.user_id=b.user_id and pref.birthday_greetings is true
  join auth.users u on u.id=b.user_id
  join public.profiles p on p.id=u.id
  where b.birth_month=extract(month from today_utc)::smallint
    and b.birth_day=extract(day from today_utc)::smallint
    and u.email_confirmed_at is not null and u.deleted_at is null
    and coalesce(p.account_status,'active')='active'
    and nullif(trim(u.email),'') is not null
    and not exists(select 1 from private.email_suppressions s where s.email=lower(trim(u.email)));
  if coalesce(p_dry_run,true) or dispatch is distinct from true then
    return jsonb_build_object('enabled',coalesce(dispatch,false),'eligible',eligible,'enqueued',0);
  end if;

  insert into private.email_jobs(event_key,template,recipient_email,payload)
  select 'birthday-greeting:'||b.user_id::text||':'||extract(year from today_utc)::integer::text,
    'birthday_greeting',lower(trim(u.email)),
    jsonb_build_object('user_id',u.id,'name',left(coalesce(nullif(p.display_name,''),nullif(p.username,''),split_part(u.email,'@',1)),80),
      'birthday_month',b.birth_month,'birthday_day',b.birth_day,'birthday_date',today_utc::text)
  from private.member_birthdays b
  join public.email_notification_preferences pref on pref.user_id=b.user_id and pref.birthday_greetings is true
  join auth.users u on u.id=b.user_id
  join public.profiles p on p.id=u.id
  where b.birth_month=extract(month from today_utc)::smallint
    and b.birth_day=extract(day from today_utc)::smallint
    and u.email_confirmed_at is not null and u.deleted_at is null
    and coalesce(p.account_status,'active')='active'
    and nullif(trim(u.email),'') is not null
    and not exists(select 1 from private.email_suppressions s where s.email=lower(trim(u.email)))
  order by b.user_id
  limit least(greatest(coalesce(p_limit,10),1),1000)
  on conflict(event_key) do nothing;
  get diagnostics enqueued=row_count;
  return jsonb_build_object('enabled',true,'eligible',eligible,'enqueued',enqueued);
end $function$;
revoke all on function public.prepare_birthday_greetings(boolean,integer) from public,anon,authenticated;
grant execute on function public.prepare_birthday_greetings(boolean,integer) to service_role;

create or replace function public.can_send_member_greeting(
  p_user_id uuid,p_email text,p_template text,p_campaign_id uuid default null,
  p_birthday_date date default null
) returns boolean language plpgsql stable security definer
set search_path to pg_catalog,private,public
as $function$
declare address text:=lower(trim(coalesce(p_email,'')));
        today_utc date:=(now() at time zone 'UTC')::date;
begin
  if current_setting('request.jwt.claim.role',true) is distinct from 'service_role'
  then raise exception 'forbidden' using errcode='42501'; end if;
  if p_user_id is null or address='' or p_template not in ('birthday_greeting','seasonal_greeting') then return false; end if;
  if not exists(select 1 from auth.users u join public.profiles p on p.id=u.id
     where u.id=p_user_id and lower(trim(u.email))=address
       and u.email_confirmed_at is not null and u.deleted_at is null
       and coalesce(p.account_status,'active')='active') then return false; end if;
  if exists(select 1 from private.email_suppressions s where s.email=address) then return false; end if;
  if p_template='birthday_greeting' then
    if p_birthday_date is null or p_birthday_date>today_utc
       or p_birthday_date<today_utc-7 then return false; end if;
    return exists(select 1 from private.member_greeting_delivery_controls c
      join private.member_birthdays b on b.user_id=p_user_id
      join public.email_notification_preferences pref on pref.user_id=p_user_id
      where c.singleton and c.birthday_enabled=true and pref.birthday_greetings=true
        and b.birth_month=extract(month from p_birthday_date)::smallint
        and b.birth_day=extract(day from p_birthday_date)::smallint);
  end if;
  return exists(select 1 from private.member_greeting_delivery_controls c
    join public.email_notification_preferences pref on pref.user_id=p_user_id
    join private.member_greeting_campaigns campaign on campaign.id=p_campaign_id
    where c.singleton and c.seasonal_enabled=true and pref.seasonal_greetings=true
      and campaign.id=p_campaign_id
      and campaign.created_at>=now()-interval '30 days');
end $function$;
revoke all on function public.can_send_member_greeting(uuid,text,text,uuid,date) from public,anon,authenticated;
grant execute on function public.can_send_member_greeting(uuid,text,text,uuid,date) to service_role;

create or replace function public.cache_birthday_greeting_message(p_job_id uuid,p_message text)
returns boolean language plpgsql security definer
set search_path to pg_catalog,private
as $function$
declare rows_changed integer;
begin
  if current_setting('request.jwt.claim.role',true) is distinct from 'service_role'
  then raise exception 'forbidden' using errcode='42501'; end if;
  if char_length(trim(coalesce(p_message,''))) not between 20 and 1200 then return false; end if;
  update private.email_jobs j
  set payload=jsonb_set(j.payload,'{blip_message}',to_jsonb(trim(p_message)),true),
      updated_at=now()
  where j.id=p_job_id and j.template='birthday_greeting' and j.status='processing';
  get diagnostics rows_changed=row_count;
  return rows_changed=1;
end $function$;
revoke all on function public.cache_birthday_greeting_message(uuid,text) from public,anon,authenticated;
grant execute on function public.cache_birthday_greeting_message(uuid,text) to service_role;

create or replace function public.opt_out_member_greeting_email(p_user_id uuid,p_category text)
returns boolean language plpgsql security definer
set search_path to pg_catalog,private,public
as $function$
declare changed integer:=0;
begin
  if current_setting('request.jwt.claim.role',true) is distinct from 'service_role'
  then raise exception 'forbidden' using errcode='42501'; end if;
  if p_user_id is null or p_category not in ('seasonal_greetings','birthday_greetings') then return false; end if;
  if p_category='seasonal_greetings' then
    update public.email_notification_preferences set seasonal_greetings=false,updated_at=now() where user_id=p_user_id;
  else
    update public.email_notification_preferences set birthday_greetings=false,updated_at=now() where user_id=p_user_id;
  end if;
  get diagnostics changed=row_count;
  return changed=1;
end $function$;
revoke all on function public.opt_out_member_greeting_email(uuid,text) from public,anon,authenticated;
grant execute on function public.opt_out_member_greeting_email(uuid,text) to service_role;

create or replace function public.set_member_greeting_delivery(p_seasonal_enabled boolean,p_birthday_enabled boolean)
returns boolean language plpgsql security definer
set search_path to pg_catalog,private
as $function$
begin
  if current_setting('request.jwt.claim.role',true) is distinct from 'service_role'
  then raise exception 'forbidden' using errcode='42501'; end if;
  insert into private.member_greeting_delivery_controls(singleton,seasonal_enabled,birthday_enabled,updated_at)
  values(true,coalesce(p_seasonal_enabled,false),coalesce(p_birthday_enabled,false),now())
  on conflict(singleton) do update set seasonal_enabled=excluded.seasonal_enabled,
    birthday_enabled=excluded.birthday_enabled,updated_at=now();
  return true;
end $function$;
revoke all on function public.set_member_greeting_delivery(boolean,boolean) from public,anon,authenticated;
grant execute on function public.set_member_greeting_delivery(boolean,boolean) to service_role;

create or replace function public.member_greeting_delivery_status()
returns jsonb language sql stable security definer
set search_path to pg_catalog,private
as $function$
  select jsonb_build_object(
    'seasonal_enabled',coalesce(c.seasonal_enabled,false),
    'birthday_enabled',coalesce(c.birthday_enabled,false)
  )
  from private.member_greeting_delivery_controls c
  where c.singleton
$function$;
revoke all on function public.member_greeting_delivery_status() from public,anon,authenticated;
grant execute on function public.member_greeting_delivery_status() to service_role;

notify pgrst,'reload schema';
