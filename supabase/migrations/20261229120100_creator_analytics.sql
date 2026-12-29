begin;

create table if not exists public.viewer_privacy_settings (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  reveal_view_history boolean not null default false,
  updated_at timestamptz not null default now()
);

create table if not exists public.profile_views (
  profile_id uuid not null references public.profiles (id) on delete cascade,
  viewer_id uuid not null references public.profiles (id) on delete cascade,
  viewed_on date not null default (timezone('utc', now()))::date,
  last_viewed_at timestamptz not null default now(),
  primary key (profile_id, viewer_id, viewed_on),
  check (profile_id <> viewer_id)
);

create table if not exists public.video_views (
  video_id uuid not null references public.videos (id) on delete cascade,
  viewer_id uuid not null references public.profiles (id) on delete cascade,
  viewed_on date not null default (timezone('utc', now()))::date,
  last_viewed_at timestamptz not null default now(),
  primary key (video_id, viewer_id, viewed_on)
);

create index if not exists profile_views_profile_day_idx
  on public.profile_views (profile_id, viewed_on desc, last_viewed_at desc);
create index if not exists video_views_video_day_idx
  on public.video_views (video_id, viewed_on desc, last_viewed_at desc);

alter table public.viewer_privacy_settings enable row level security;
alter table public.profile_views enable row level security;
alter table public.video_views enable row level security;

revoke all on table public.viewer_privacy_settings, public.profile_views, public.video_views
  from public, anon, authenticated;

grant select, insert, update on public.viewer_privacy_settings to authenticated;

drop policy if exists "Users read their viewer privacy setting" on public.viewer_privacy_settings;
create policy "Users read their viewer privacy setting"
  on public.viewer_privacy_settings for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "Users create their viewer privacy setting" on public.viewer_privacy_settings;
create policy "Users create their viewer privacy setting"
  on public.viewer_privacy_settings for insert to authenticated
  with check (user_id = (select auth.uid()));

drop policy if exists "Users update their viewer privacy setting" on public.viewer_privacy_settings;
create policy "Users update their viewer privacy setting"
  on public.viewer_privacy_settings for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create or replace function public.record_profile_view(_profile_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or _profile_id = (select auth.uid()) then
    return;
  end if;

  insert into public.profile_views (profile_id, viewer_id, viewed_on, last_viewed_at)
  select p.id, (select auth.uid()), (timezone('utc', now()))::date, now()
  from public.profiles p
  where p.id = _profile_id
    and not exists (
      select 1 from public.user_blocks b
      where (b.blocker_id = (select auth.uid()) and b.blocked_id = p.id)
         or (b.blocker_id = p.id and b.blocked_id = (select auth.uid()))
    )
  on conflict (profile_id, viewer_id, viewed_on)
  do update set last_viewed_at = excluded.last_viewed_at;
end;
$$;

create or replace function public.record_video_view(_video_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null then
    return;
  end if;

  insert into public.video_views (video_id, viewer_id, viewed_on, last_viewed_at)
  select v.id, (select auth.uid()), (timezone('utc', now()))::date, now()
  from public.videos v
  where v.id = _video_id
    and v.visibility = 'public'
    and v.creator_id <> (select auth.uid())
    and not exists (
      select 1 from public.user_blocks b
      where (b.blocker_id = (select auth.uid()) and b.blocked_id = v.creator_id)
         or (b.blocker_id = v.creator_id and b.blocked_id = (select auth.uid()))
    )
  on conflict (video_id, viewer_id, viewed_on)
  do update set last_viewed_at = excluded.last_viewed_at;
end;
$$;

create or replace function public.get_creator_analytics(_creator_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or _creator_id <> (select auth.uid()) then
    raise exception 'Analytics are only available to the signed-in creator.';
  end if;

  return jsonb_build_object(
    'followers',
    (
      select count(*) from public.follows f
      where f.following_id = _creator_id
    ),
    'profile_views',
    (
      select count(*) from public.profile_views pv
      where pv.profile_id = _creator_id
    ),
    'video_views',
    (
      select count(*)
      from public.video_views vv
      join public.videos v on v.id = vv.video_id
      where v.creator_id = _creator_id
    ),
    'profile_viewers',
    coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'id', viewer.id,
            'username', viewer.username,
            'display_name', viewer.display_name,
            'views', viewer.views,
            'last_viewed_at', viewer.last_viewed_at
          )
          order by viewer.last_viewed_at desc
        )
        from (
          select p.id, p.username, p.display_name, count(*) as views, max(pv.last_viewed_at) as last_viewed_at
          from public.profile_views pv
          join public.profiles p on p.id = pv.viewer_id
          join public.viewer_privacy_settings s
            on s.user_id = p.id and s.reveal_view_history
          where pv.profile_id = _creator_id
          group by p.id, p.username, p.display_name
          order by max(pv.last_viewed_at) desc
          limit 25
        ) viewer
      ),
      '[]'::jsonb
    ),
    'videos',
    coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'id', v.id,
            'title', v.title,
            'views', (
              select count(*) from public.video_views vv
              where vv.video_id = v.id
            ),
            'viewers', coalesce(
              (
                select jsonb_agg(
                  jsonb_build_object(
                    'id', viewer.id,
                    'username', viewer.username,
                    'display_name', viewer.display_name,
                    'views', viewer.views,
                    'last_viewed_at', viewer.last_viewed_at
                  )
                  order by viewer.last_viewed_at desc
                )
                from (
                  select p.id, p.username, p.display_name, count(*) as views, max(vv.last_viewed_at) as last_viewed_at
                  from public.video_views vv
                  join public.profiles p on p.id = vv.viewer_id
                  join public.viewer_privacy_settings s
                    on s.user_id = p.id and s.reveal_view_history
                  where vv.video_id = v.id
                  group by p.id, p.username, p.display_name
                  order by max(vv.last_viewed_at) desc
                  limit 25
                ) viewer
              ),
              '[]'::jsonb
            )
          )
          order by v.created_at desc
        )
        from public.videos v
        where v.creator_id = _creator_id
          and v.id in (
            select recent.id
            from public.videos recent
            where recent.creator_id = _creator_id
            order by recent.created_at desc
            limit 25
          )
      ),
      '[]'::jsonb
    )
  );
end;
$$;

revoke all on function public.record_profile_view(uuid) from public, anon, authenticated;
revoke all on function public.record_video_view(uuid) from public, anon, authenticated;
revoke all on function public.get_creator_analytics(uuid) from public, anon, authenticated;
grant execute on function public.record_profile_view(uuid) to authenticated;
grant execute on function public.record_video_view(uuid) to authenticated;
grant execute on function public.get_creator_analytics(uuid) to authenticated;

commit;
