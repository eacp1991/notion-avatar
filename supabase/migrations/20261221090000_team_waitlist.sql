begin;
create table public.team_waitlist (
  email text primary key check (email = lower(trim(email)) and length(email) between 5 and 254),
  seats smallint not null check (seats in (5, 15)),
  locale text not null check (locale in ('en','zh','zh-TW','ko','ja','es','fr','de','ru','pt')),
  source text not null check (source in ('home','result','pricing','direct')),
  created_at timestamptz not null default now()
);
create table public.team_waitlist_limits (
  bucket text primary key,
  attempts integer not null default 1,
  created_at timestamptz not null default now()
);
alter table public.team_waitlist enable row level security;
alter table public.team_waitlist_limits enable row level security;
revoke all on public.team_waitlist,public.team_waitlist_limits from public,anon,authenticated;
grant select,insert on public.team_waitlist to service_role;
grant select,insert,update on public.team_waitlist_limits to service_role;

-- Preserve the original attribution. Do not reveal whether the address already exists.
create function public.join_team_waitlist(p_email text, p_seats smallint, p_locale text, p_source text, p_bucket text)
returns boolean language plpgsql security invoker set search_path = '' as $$
begin
  insert into public.team_waitlist_limits(bucket) values (p_bucket)
  on conflict (bucket) do update set attempts = public.team_waitlist_limits.attempts + 1
  where public.team_waitlist_limits.attempts < 12;
  if not found then return false; end if;
  insert into public.team_waitlist(email,seats,locale,source)
  values (p_email,p_seats,p_locale,p_source) on conflict (email) do nothing;
  return true;
end $$;
revoke all on function public.join_team_waitlist(text,smallint,text,text,text) from public,anon,authenticated;
grant execute on function public.join_team_waitlist(text,smallint,text,text,text) to service_role;
select cron.schedule('expire-team-waitlist','43 * * * *',$job$
 delete from public.team_waitlist_limits where created_at < now() - interval '1 hour';
 delete from public.team_waitlist where created_at < now() - interval '90 days';
$job$);
commit;
