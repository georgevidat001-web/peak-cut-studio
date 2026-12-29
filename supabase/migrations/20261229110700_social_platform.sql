begin;

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username text not null unique check (username ~ '^[a-z0-9_]{3,24}$'),
  display_name text not null check (char_length(display_name) between 1 and 60),
  bio text not null default '' check (char_length(bio) <= 280),
  created_at timestamptz not null default now()
);

create or replace function public.create_profile_for_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  requested_username text;
  requested_display_name text;
begin
  requested_username := lower(coalesce(new.raw_user_meta_data ->> 'username', ''));
  if requested_username = '' then
    requested_username := 'creator_' || replace(left(new.id::text, 16), '-', '');
  end if;

  requested_display_name := coalesce(
    nullif(new.raw_user_meta_data ->> 'display_name', ''),
    requested_username
  );

  insert into public.profiles (id, username, display_name)
  values (new.id, requested_username, requested_display_name)
  on conflict (id) do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created_profile on auth.users;
create trigger on_auth_user_created_profile
  after insert on auth.users
  for each row execute function public.create_profile_for_new_user();

create table if not exists public.videos (
  id uuid primary key default gen_random_uuid(),
  creator_id uuid not null references public.profiles (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 100),
  caption text not null default '' check (char_length(caption) <= 1000),
  storage_path text not null unique,
  visibility text not null default 'public' check (visibility in ('public', 'private')),
  created_at timestamptz not null default now(),
  check (storage_path like creator_id::text || '/%')
);

create index if not exists videos_public_created_idx
  on public.videos (created_at desc) where visibility = 'public';
create index if not exists videos_creator_created_idx
  on public.videos (creator_id, created_at desc);

create table if not exists public.likes (
  video_id uuid not null references public.videos (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (video_id, user_id)
);
create index if not exists likes_user_video_idx on public.likes (user_id, video_id);

create table if not exists public.follows (
  follower_id uuid not null references public.profiles (id) on delete cascade,
  following_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (follower_id, following_id),
  check (follower_id <> following_id)
);
create index if not exists follows_following_follower_idx
  on public.follows (following_id, follower_id);

create table if not exists public.user_blocks (
  blocker_id uuid not null references public.profiles (id) on delete cascade,
  blocked_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);
create index if not exists user_blocks_blocked_blocker_idx
  on public.user_blocks (blocked_id, blocker_id);

create table if not exists public.message_conversations (
  id uuid primary key default gen_random_uuid(),
  user_one uuid not null references public.profiles (id) on delete cascade,
  user_two uuid not null references public.profiles (id) on delete cascade,
  initiator_id uuid not null references public.profiles (id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted')),
  created_at timestamptz not null default now(),
  unique (user_one, user_two),
  check (user_one < user_two),
  check (initiator_id in (user_one, user_two))
);
create index if not exists conversations_user_one_created_idx
  on public.message_conversations (user_one, created_at desc);
create index if not exists conversations_user_two_created_idx
  on public.message_conversations (user_two, created_at desc);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.message_conversations (id) on delete cascade,
  sender_id uuid not null references public.profiles (id) on delete cascade,
  body text not null check (char_length(trim(body)) between 1 and 4000),
  created_at timestamptz not null default now()
);

create index if not exists messages_conversation_created_idx
  on public.messages (conversation_id, created_at);

create table if not exists public.content_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references public.profiles (id) on delete cascade,
  target_user_id uuid references public.profiles (id) on delete cascade,
  video_id uuid references public.videos (id) on delete cascade,
  reason text not null check (char_length(trim(reason)) between 1 and 500),
  created_at timestamptz not null default now(),
  check (num_nonnulls(target_user_id, video_id) = 1),
  check (target_user_id is null or target_user_id <> reporter_id)
);

alter table public.profiles enable row level security;
alter table public.videos enable row level security;
alter table public.likes enable row level security;
alter table public.follows enable row level security;
alter table public.user_blocks enable row level security;
alter table public.message_conversations enable row level security;
alter table public.messages enable row level security;
alter table public.content_reports enable row level security;

revoke all on table
  public.profiles,
  public.videos,
  public.likes,
  public.follows,
  public.user_blocks,
  public.message_conversations,
  public.messages,
  public.content_reports
from public, anon, authenticated;

grant select on public.profiles to anon, authenticated;
grant update (display_name, bio) on public.profiles to authenticated;
grant select on public.videos to anon, authenticated;
grant insert, update, delete on public.videos to authenticated;
grant select on public.likes to anon, authenticated;
grant insert, delete on public.likes to authenticated;
grant select on public.follows to anon, authenticated;
grant insert, delete on public.follows to authenticated;
grant select on public.user_blocks to anon, authenticated;
grant insert, delete on public.user_blocks to authenticated;
grant select, insert on public.message_conversations to authenticated;
grant update (status) on public.message_conversations to authenticated;
grant select, insert on public.messages to authenticated;
grant select, insert on public.content_reports to authenticated;

drop policy if exists "Profiles are publicly readable" on public.profiles;
create policy "Profiles are publicly readable"
  on public.profiles for select to anon, authenticated using (true);

drop policy if exists "Users update their own profile" on public.profiles;
create policy "Users update their own profile"
  on public.profiles for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

drop policy if exists "Read public and own videos" on public.videos;
create policy "Read public and own videos"
  on public.videos for select to anon, authenticated
  using (
    creator_id = (select auth.uid())
    or (
      visibility = 'public'
      and not exists (
        select 1
        from public.user_blocks b
        where (b.blocker_id = (select auth.uid()) and b.blocked_id = creator_id)
           or (b.blocker_id = creator_id and b.blocked_id = (select auth.uid()))
      )
    )
  );

drop policy if exists "Users create their own videos" on public.videos;
create policy "Users create their own videos"
  on public.videos for insert to authenticated
  with check (
    creator_id = (select auth.uid())
    and storage_path like (select auth.uid())::text || '/%'
  );

drop policy if exists "Users update their own videos" on public.videos;
create policy "Users update their own videos"
  on public.videos for update to authenticated
  using (creator_id = (select auth.uid()))
  with check (
    creator_id = (select auth.uid())
    and storage_path like (select auth.uid())::text || '/%'
  );

drop policy if exists "Users delete their own videos" on public.videos;
create policy "Users delete their own videos"
  on public.videos for delete to authenticated
  using (creator_id = (select auth.uid()));

drop policy if exists "Read likes on visible videos" on public.likes;
create policy "Read likes on visible videos"
  on public.likes for select to anon, authenticated
  using (
    exists (
      select 1 from public.videos v
      where v.id = video_id
    )
  );

drop policy if exists "Users like visible videos" on public.likes;
create policy "Users like visible videos"
  on public.likes for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.videos v
      where v.id = video_id
    )
  );

drop policy if exists "Users remove their own likes" on public.likes;
create policy "Users remove their own likes"
  on public.likes for delete to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "Follows are publicly readable" on public.follows;
create policy "Follows are publicly readable"
  on public.follows for select to anon, authenticated using (true);

drop policy if exists "Users follow other users" on public.follows;
create policy "Users follow other users"
  on public.follows for insert to authenticated
  with check (
    follower_id = (select auth.uid())
    and not exists (
      select 1 from public.user_blocks b
      where (b.blocker_id = follower_id and b.blocked_id = following_id)
         or (b.blocker_id = following_id and b.blocked_id = follower_id)
    )
  );

drop policy if exists "Users unfollow users" on public.follows;
create policy "Users unfollow users"
  on public.follows for delete to authenticated
  using (follower_id = (select auth.uid()));

drop policy if exists "Users read blocks involving themselves" on public.user_blocks;
create policy "Users read blocks involving themselves"
  on public.user_blocks for select to anon, authenticated
  using (
    (select auth.uid()) is not null
    and ((select auth.uid()) = blocker_id or (select auth.uid()) = blocked_id)
  );

drop policy if exists "Users block other users" on public.user_blocks;
create policy "Users block other users"
  on public.user_blocks for insert to authenticated
  with check (blocker_id = (select auth.uid()));

drop policy if exists "Users unblock users" on public.user_blocks;
create policy "Users unblock users"
  on public.user_blocks for delete to authenticated
  using (blocker_id = (select auth.uid()));

drop policy if exists "Participants read conversations" on public.message_conversations;
create policy "Participants read conversations"
  on public.message_conversations for select to authenticated
  using (
    (select auth.uid()) in (user_one, user_two)
    and not exists (
      select 1 from public.user_blocks b
      where (b.blocker_id = user_one and b.blocked_id = user_two)
         or (b.blocker_id = user_two and b.blocked_id = user_one)
    )
  );

drop policy if exists "Users start message requests" on public.message_conversations;
create policy "Users start message requests"
  on public.message_conversations for insert to authenticated
  with check (
    initiator_id = (select auth.uid())
    and (select auth.uid()) in (user_one, user_two)
    and status = 'pending'
    and not exists (
      select 1 from public.user_blocks b
      where (b.blocker_id = user_one and b.blocked_id = user_two)
         or (b.blocker_id = user_two and b.blocked_id = user_one)
    )
  );

drop policy if exists "Recipients accept message requests" on public.message_conversations;
create policy "Recipients accept message requests"
  on public.message_conversations for update to authenticated
  using (
    status = 'pending'
    and initiator_id <> (select auth.uid())
    and (select auth.uid()) in (user_one, user_two)
  )
  with check (
    status = 'accepted'
    and initiator_id <> (select auth.uid())
    and (select auth.uid()) in (user_one, user_two)
  );

create or replace function public.can_send_message(_conversation_id uuid, _sender_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.message_conversations c
    where c.id = _conversation_id
      and _sender_id = (select auth.uid())
      and _sender_id in (c.user_one, c.user_two)
      and not exists (
        select 1 from public.user_blocks b
        where (b.blocker_id = c.user_one and b.blocked_id = c.user_two)
           or (b.blocker_id = c.user_two and b.blocked_id = c.user_one)
      )
      and (
        c.status = 'accepted'
        or (
          c.status = 'pending'
          and c.initiator_id = _sender_id
          and not exists (
            select 1 from public.messages m
            where m.conversation_id = c.id
          )
        )
      )
  );
$$;

grant execute on function public.can_send_message(uuid, uuid) to authenticated;
revoke all on function public.can_send_message(uuid, uuid) from public, anon;

drop policy if exists "Participants read messages" on public.messages;
create policy "Participants read messages"
  on public.messages for select to authenticated
  using (
    exists (
      select 1
      from public.message_conversations c
      where c.id = conversation_id
        and (select auth.uid()) in (c.user_one, c.user_two)
        and not exists (
          select 1 from public.user_blocks b
          where (b.blocker_id = c.user_one and b.blocked_id = c.user_two)
             or (b.blocker_id = c.user_two and b.blocked_id = c.user_one)
        )
    )
  );

drop policy if exists "Users send allowed messages" on public.messages;
create policy "Users send allowed messages"
  on public.messages for insert to authenticated
  with check (public.can_send_message(conversation_id, sender_id));

drop policy if exists "Users read their own reports" on public.content_reports;
create policy "Users read their own reports"
  on public.content_reports for select to authenticated
  using (reporter_id = (select auth.uid()));

drop policy if exists "Users submit reports" on public.content_reports;
create policy "Users submit reports"
  on public.content_reports for insert to authenticated
  with check (
    reporter_id = (select auth.uid())
    and (
      (target_user_id is not null and exists (
        select 1 from public.profiles p where p.id = target_user_id
      ))
      or
      (video_id is not null and exists (
        select 1 from public.videos v where v.id = video_id
      ))
    )
  );

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('videos', 'videos', false, 104857600, array['video/mp4', 'video/webm'])
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Read own or public video files" on storage.objects;
create policy "Read own or public video files"
  on storage.objects for select to anon, authenticated
  using (
    bucket_id = 'videos'
    and (
      (storage.foldername(name))[1] = (select auth.uid())::text
      or exists (
        select 1 from public.videos v
        where v.storage_path = name
          and v.visibility = 'public'
      )
    )
  );

drop policy if exists "Upload videos to own folder" on storage.objects;
create policy "Upload videos to own folder"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'videos'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "Update videos in own folder" on storage.objects;
create policy "Update videos in own folder"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'videos'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  )
  with check (
    bucket_id = 'videos'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "Delete videos in own folder" on storage.objects;
create policy "Delete videos in own folder"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'videos'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'messages'
    ) then
      execute 'alter publication supabase_realtime add table public.messages';
    end if;
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'message_conversations'
    ) then
      execute 'alter publication supabase_realtime add table public.message_conversations';
    end if;
  end if;
end;
$$;

commit;
