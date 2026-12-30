-- Blipmood live gifts (prototype design; DO NOT apply to production without review)
-- 1 QB = 1 NGN minor unit equivalent in catalogue pricing; host receives floor(50%).
create table if not exists public.gift_catalogue(
 id text primary key, name text not null, price_qb bigint not null check(price_qb>0),
 video_path text not null, active boolean not null default true);
insert into public.gift_catalogue(id,name,price_qb,video_path) values
('rose-dome','Rose Dome',2,'assets/gifts/01-rose-dome-green-screen.mp4'),
('heart','Heart',5,'assets/gifts/02-heart-green-screen.mp4'),
('crown','Crown',25,'assets/gifts/03-crown-green-screen.mp4'),
('diamond','Diamond',50,'assets/gifts/04-diamond-green-screen.mp4'),
('rocket','Rocket',100,'assets/gifts/05-rocket-green-screen.mp4'),
('coin-shower','Coin Shower',200,'assets/gifts/06-coin-shower-green-screen.mp4'),
('rosa-nebula','Rosa Nebula',1500,'assets/gifts/07-rosa-nebula-green-screen.mp4'),
('lion','Lion',5000,'assets/gifts/08-lion-green-screen.mp4'),
('queen-universe','Queen Universe',10000,'assets/gifts/09-queen-universe-green-screen.mp4')
on conflict(id) do update set name=excluded.name,price_qb=excluded.price_qb,video_path=excluded.video_path;
create table if not exists public.qb_wallets(
 user_id uuid primary key references auth.users(id) on delete cascade,
 balance_qb bigint not null default 0 check(balance_qb>=0),
 earned_qb bigint not null default 0 check(earned_qb>=0),
 updated_at timestamptz not null default now());
create table if not exists public.gift_events(
 id uuid primary key default gen_random_uuid(),
 room_id uuid, sender_id uuid not null references auth.users(id),
 host_id uuid not null references auth.users(id),
 gift_id text not null references public.gift_catalogue(id),
 price_qb bigint not null, host_qb bigint not null, platform_qb bigint not null,
 idempotency_key text not null unique, created_at timestamptz not null default now());
create table if not exists public.qb_ledger(
 id bigint generated always as identity primary key,
 user_id uuid not null, delta_qb bigint not null, kind text not null,
 gift_event_id uuid references public.gift_events(id), created_at timestamptz not null default now());
alter table public.gift_catalogue enable row level security;
alter table public.qb_wallets enable row level security;
alter table public.gift_events enable row level security;
alter table public.qb_ledger enable row level security;
create policy gift_catalogue_read on public.gift_catalogue for select using(active);
create policy qb_wallet_own_read on public.qb_wallets for select using(auth.uid()=user_id);
create policy gift_events_party_read on public.gift_events for select using(auth.uid() in (sender_id,host_id));
create policy qb_ledger_own_read on public.qb_ledger for select using(auth.uid()=user_id);
-- Atomic send: clients never update balances directly.
create or replace function public.send_live_gift(p_room uuid,p_host uuid,p_gift text,p_idempotency text)
returns uuid language plpgsql security definer set search_path=public as $$
declare v_price bigint; v_host bigint; v_event uuid; v_sender uuid:=auth.uid();
begin
 if v_sender is null or v_sender=p_host then raise exception 'invalid sender/host'; end if;
 select price_qb into v_price from gift_catalogue where id=p_gift and active for share;
 if v_price is null then raise exception 'unknown gift'; end if;
 v_host:=v_price/2;
 insert into qb_wallets(user_id) values(v_sender),(p_host) on conflict do nothing;
 update qb_wallets set balance_qb=balance_qb-v_price,updated_at=now()
  where user_id=v_sender and balance_qb>=v_price;
 if not found then raise exception 'insufficient QB'; end if;
 update qb_wallets set earned_qb=earned_qb+v_host,updated_at=now() where user_id=p_host;
 insert into gift_events(room_id,sender_id,host_id,gift_id,price_qb,host_qb,platform_qb,idempotency_key)
 values(p_room,v_sender,p_host,p_gift,v_price,v_host,v_price-v_host,p_idempotency) returning id into v_event;
 insert into qb_ledger(user_id,delta_qb,kind,gift_event_id) values
  (v_sender,-v_price,'gift_send',v_event),(p_host,v_host,'gift_receive',v_event);
 return v_event;
end $$;
revoke all on function public.send_live_gift(uuid,uuid,text,text) from public,anon;
grant execute on function public.send_live_gift(uuid,uuid,text,text) to authenticated;
