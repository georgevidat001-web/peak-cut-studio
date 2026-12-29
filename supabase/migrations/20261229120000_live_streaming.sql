begin;

create table if not exists public.live_rooms (
  id uuid primary key default gen_random_uuid(),
  host_id uuid not null references public.profiles (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 100),
  status text not null default 'live' check (status in ('live', 'ended')),
  started_at timestamptz not null default now(),
  last_heartbeat_at timestamptz not null default now(),
  ended_at timestamptz,
  check (
    (status = 'live' and ended_at is null)
    or (status = 'ended' and ended_at is not null)
  )
);

create unique index if not exists live_rooms_one_active_per_host_idx
  on public.live_rooms (host_id) where status = 'live';
create index if not exists live_rooms_public_active_idx
  on public.live_rooms (last_heartbeat_at desc) where status = 'live';

create table if not exists public.live_viewers (
  room_id uuid not null references public.live_rooms (id) on delete cascade,
  viewer_id uuid not null references public.profiles (id) on delete cascade,
  joined_at timestamptz not null default now(),
  last_heartbeat_at timestamptz not null default now(),
  primary key (room_id, viewer_id)
);

create table if not exists public.live_signals (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.live_rooms (id) on delete cascade,
  sender_id uuid not null references public.profiles (id) on delete cascade,
  recipient_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null check (kind in ('offer', 'answer', 'ice', 'leave')),
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  check (sender_id <> recipient_id),
  check (jsonb_typeof(payload) = 'object' and octet_length(payload::text) <= 65536)
);

create index if not exists live_signals_room_recipient_created_idx
  on public.live_signals (room_id, recipient_id, created_at);

alter table public.live_rooms enable row level security;
alter table public.live_viewers enable row level security;
alter table public.live_signals enable row level security;

revoke all on table public.live_rooms, public.live_viewers, public.live_signals
  from public, anon, authenticated;

grant select on public.live_rooms to anon, authenticated;
grant insert on public.live_rooms to authenticated;
grant update (status, last_heartbeat_at, ended_at) on public.live_rooms to authenticated;
grant select, insert, update (room_id, viewer_id, last_heartbeat_at), delete on public.live_viewers to authenticated;
grant select, insert, delete on public.live_signals to authenticated;

drop policy if exists "Read active public live rooms and own history" on public.live_rooms;
create policy "Read active public live rooms and own history"
  on public.live_rooms for select to anon, authenticated
  using (
    host_id = (select auth.uid())
    or (
      status = 'live'
      and last_heartbeat_at > now() - interval '75 seconds'
      and not exists (
        select 1 from public.user_blocks b
        where (b.blocker_id = (select auth.uid()) and b.blocked_id = host_id)
           or (b.blocker_id = host_id and b.blocked_id = (select auth.uid()))
      )
    )
  );

drop policy if exists "Users start their own live rooms" on public.live_rooms;
create policy "Users start their own live rooms"
  on public.live_rooms for insert to authenticated
  with check (
    host_id = (select auth.uid())
    and status = 'live'
    and ended_at is null
    and last_heartbeat_at <= now() + interval '30 seconds'
  );

drop policy if exists "Hosts heartbeat and end live rooms" on public.live_rooms;
create policy "Hosts heartbeat and end live rooms"
  on public.live_rooms for update to authenticated
  using (host_id = (select auth.uid()) and status = 'live')
  with check (
    host_id = (select auth.uid())
    and (
      (status = 'live' and ended_at is null)
      or (status = 'ended' and ended_at is not null)
    )
    and last_heartbeat_at <= now() + interval '30 seconds'
  );

drop policy if exists "Participants read live viewers" on public.live_viewers;
create policy "Participants read live viewers"
  on public.live_viewers for select to authenticated
  using (
    viewer_id = (select auth.uid())
    or exists (
      select 1 from public.live_rooms r
      where r.id = room_id and r.host_id = (select auth.uid())
    )
  );

drop policy if exists "Users join active live rooms" on public.live_viewers;
create policy "Users join active live rooms"
  on public.live_viewers for insert to authenticated
  with check (
    viewer_id = (select auth.uid())
    and exists (
      select 1 from public.live_rooms r
      where r.id = room_id
        and r.status = 'live'
        and r.last_heartbeat_at > now() - interval '75 seconds'
        and r.host_id <> (select auth.uid())
        and not exists (
          select 1 from public.user_blocks b
          where (b.blocker_id = r.host_id and b.blocked_id = (select auth.uid()))
             or (b.blocker_id = (select auth.uid()) and b.blocked_id = r.host_id)
        )
    )
  );

drop policy if exists "Users refresh their live viewer presence" on public.live_viewers;
create policy "Users refresh their live viewer presence"
  on public.live_viewers for update to authenticated
  using (viewer_id = (select auth.uid()))
  with check (
    viewer_id = (select auth.uid())
    and exists (
      select 1 from public.live_rooms r
      where r.id = room_id
        and r.status = 'live'
        and r.last_heartbeat_at > now() - interval '75 seconds'
        and r.host_id <> (select auth.uid())
        and not exists (
          select 1 from public.user_blocks b
          where (b.blocker_id = r.host_id and b.blocked_id = (select auth.uid()))
             or (b.blocker_id = (select auth.uid()) and b.blocked_id = r.host_id)
        )
    )
  );

drop policy if exists "Users or hosts leave live rooms" on public.live_viewers;
create policy "Users or hosts leave live rooms"
  on public.live_viewers for delete to authenticated
  using (
    viewer_id = (select auth.uid())
    or exists (
      select 1 from public.live_rooms r
      where r.id = room_id and r.host_id = (select auth.uid())
    )
  );

drop policy if exists "Participants receive addressed live signals" on public.live_signals;
create policy "Participants receive addressed live signals"
  on public.live_signals for select to authenticated
  using (
    recipient_id = (select auth.uid())
    and exists (
      select 1 from public.live_rooms r
      where r.id = room_id
        and r.status = 'live'
        and r.last_heartbeat_at > now() - interval '75 seconds'
        and (
          r.host_id = (select auth.uid())
          or exists (
            select 1 from public.live_viewers lv
            where lv.room_id = r.id and lv.viewer_id = (select auth.uid())
          )
        )
    )
  );

drop policy if exists "Participants send live signals" on public.live_signals;
create policy "Participants send live signals"
  on public.live_signals for insert to authenticated
  with check (
    sender_id = (select auth.uid())
    and exists (
      select 1 from public.live_rooms r
      where r.id = room_id
        and r.status = 'live'
        and r.last_heartbeat_at > now() - interval '75 seconds'
        and (
          (
            r.host_id = sender_id
            and recipient_id <> r.host_id
            and exists (
              select 1 from public.live_viewers lv
              where lv.room_id = r.id and lv.viewer_id = recipient_id
            )
          )
          or (
            recipient_id = r.host_id
            and sender_id <> r.host_id
            and exists (
              select 1 from public.live_viewers lv
              where lv.room_id = r.id and lv.viewer_id = sender_id
            )
          )
        )
    )
  );

drop policy if exists "Recipients and hosts clear live signals" on public.live_signals;
create policy "Recipients and hosts clear live signals"
  on public.live_signals for delete to authenticated
  using (
    recipient_id = (select auth.uid())
    or exists (
      select 1 from public.live_rooms r
      where r.id = room_id and r.host_id = (select auth.uid())
    )
  );

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'live_rooms'
    ) then
      execute 'alter publication supabase_realtime add table public.live_rooms';
    end if;
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'live_signals'
    ) then
      execute 'alter publication supabase_realtime add table public.live_signals';
    end if;
  end if;
end;
$$;

commit;
