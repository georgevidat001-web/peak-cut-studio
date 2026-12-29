begin;

alter table public.profiles
  add column if not exists is_verified boolean not null default false;

create or replace function public.refresh_follower_verification()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_creator uuid;
  follower_total bigint;
begin
  if tg_op = 'DELETE' then
    target_creator := old.following_id;
  else
    target_creator := new.following_id;
  end if;

  perform 1
  from public.profiles p
  where p.id = target_creator
  for update;

  select count(*) into follower_total
  from public.follows f
  where f.following_id = target_creator;

  update public.profiles
  set is_verified = follower_total > 5000
  where id = target_creator;

  return null;
end;
$$;

drop trigger if exists refresh_verified_after_follow_change on public.follows;
create trigger refresh_verified_after_follow_change
  after insert or delete on public.follows
  for each row execute function public.refresh_follower_verification();

update public.profiles p
set is_verified = (
  select count(*) > 5000
  from public.follows f
  where f.following_id = p.id
);

revoke all on function public.refresh_follower_verification() from public, anon, authenticated;

commit;
