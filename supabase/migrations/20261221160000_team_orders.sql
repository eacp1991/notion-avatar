begin;

create table public.team_orders (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  members integer not null check (members between 2 and 15),
  session_id text not null unique,
  amount integer not null check (amount = case when members <= 5 then 999 else 1999 end),
  payment_intent text unique,
  created_at timestamptz not null default now(),
  paid_at timestamptz,
  check ((paid_at is null) = (payment_intent is null))
);
create index team_orders_owner on public.team_orders(user_id,created_at desc);
create table public.team_images (
  order_id uuid not null references public.team_orders(id) on delete cascade,
  slot integer not null check (slot between 0 and 15),
  attempts integer not null default 1,
  lease uuid,
  started_at timestamptz not null default now(),
  image text check (length(image) between 30 and 3200000 and image like 'data:image/png;base64,%'),
  fallback boolean not null default false,
  primary key(order_id,slot)
);
alter table public.team_orders enable row level security;
alter table public.team_images enable row level security;
revoke all on public.team_orders,public.team_images from public,anon,authenticated;
grant select,insert,update on public.team_orders,public.team_images to service_role;

-- Duplicate events must never restart the delivery window.
create function public.team_paid_once() returns trigger language plpgsql set search_path = '' as $$
begin
 if old.paid_at is not null then
   new.paid_at := old.paid_at;
   new.payment_intent := old.payment_intent;
 elsif new.payment_intent is not null then
   new.paid_at := now();
 end if;
 return new;
end $$;
revoke all on function public.team_paid_once() from public,anon,authenticated;
create trigger team_payment before update on public.team_orders
for each row execute function public.team_paid_once();

-- One durable lease per member. The final slot is the group portrait.
create function public.claim_team_image(p_order uuid,p_owner uuid,p_slot integer,p_lease uuid)
returns text language plpgsql security invoker set search_path = '' as $$
declare n integer; item public.team_images;
begin
 select members into n from public.team_orders where id=p_order and user_id=p_owner
 and paid_at > now()-interval '30 days' for update;
 if not found or p_slot<0 or p_slot>n then return 'invalid'; end if;
 select * into item from public.team_images where order_id=p_order and slot=p_slot for update;
 if item.image is not null then return 'ready'; end if;
 if p_slot=n and (select count(*) from public.team_images where order_id=p_order and slot<n and image is not null)<>n then return 'incomplete'; end if;
 if item.lease is not null and item.started_at>now()-interval '3 minutes' then return 'busy'; end if;
 if item.attempts>=5 and item.started_at>now()-interval '1 hour' then return 'limit'; end if;
 insert into public.team_images(order_id,slot,lease) values(p_order,p_slot,p_lease)
 on conflict(order_id,slot) do update set attempts=case
   when public.team_images.started_at<=now()-interval '1 hour' then 1
   else public.team_images.attempts+1 end, lease=p_lease, started_at=now();
 return 'claimed';
end $$;
revoke all on function public.claim_team_image(uuid,uuid,integer,uuid) from public,anon,authenticated;
grant execute on function public.claim_team_image(uuid,uuid,integer,uuid) to service_role;
select cron.schedule('expire-team-orders','26 * * * *',$job$
 delete from public.team_orders where (paid_at is null and created_at < now()-interval '48 hours')
 or paid_at < now()-interval '30 days';
$job$);
commit;
