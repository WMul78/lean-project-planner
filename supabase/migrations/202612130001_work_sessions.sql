-- Run this entire migration in the Supabase SQL Editor before deploying the UI.
begin;

create table if not exists public.work_sessions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  started_at timestamptz not null default now(),
  stopped_at timestamptz,
  note text not null default '' check (char_length(note) <= 500),
  constraint work_sessions_positive_duration check (stopped_at is null or stopped_at >= started_at)
);

-- Protect against double clicks, concurrent tabs and multiple devices.
create unique index if not exists work_sessions_one_running_per_user
  on public.work_sessions(user_id) where stopped_at is null;
create index if not exists work_sessions_history
  on public.work_sessions(user_id, workspace_id, started_at desc);

alter table public.work_sessions enable row level security;
drop policy if exists work_sessions_read_own on public.work_sessions;
create policy work_sessions_read_own on public.work_sessions
  for select to authenticated using (user_id = (select auth.uid()));

-- The browser can read its own sessions; writes only go through the two RPCs.
revoke all on public.work_sessions from anon, authenticated;
grant select on public.work_sessions to authenticated;

create or replace function public.start_work_session(p_workspace_id uuid, p_note text default '')
returns public.work_sessions
language plpgsql security definer set search_path = ''
as $$
declare v_uid uuid := auth.uid(); v_session public.work_sessions;
begin
  if v_uid is null then raise exception 'Log eerst in.'; end if;
  if not exists (select 1 from public.workspace_members where workspace_id = p_workspace_id and user_id = v_uid)
    then raise exception 'Je bent geen lid van deze werkruimte.'; end if;
  if char_length(coalesce(p_note, '')) > 500 then raise exception 'De omschrijving is te lang.'; end if;
  insert into public.work_sessions(workspace_id, user_id, note)
    values (p_workspace_id, v_uid, coalesce(p_note, ''))
    on conflict (user_id) where stopped_at is null do nothing
    returning * into v_session;
  if v_session.id is null then
    select * into v_session from public.work_sessions where user_id = v_uid and stopped_at is null;
  end if;
  return v_session;
end;
$$;

create or replace function public.stop_work_session(p_session_id uuid)
returns public.work_sessions
language plpgsql security definer set search_path = ''
as $$
declare v_session public.work_sessions;
begin
  if auth.uid() is null then raise exception 'Log eerst in.'; end if;
  select * into v_session from public.work_sessions
    where id = p_session_id and user_id = auth.uid() for update;
  if not found then raise exception 'Registratie niet gevonden.'; end if;
  -- Retrying a stop after a network failure must not change its original end time.
  if v_session.stopped_at is null then
    update public.work_sessions set stopped_at = greatest(clock_timestamp(), started_at)
      where id = v_session.id returning * into v_session;
  end if;
  return v_session;
end;
$$;

-- Dates are Amsterdam calendar dates, with an exclusive upper bound.
-- Split overnight sessions at local midnight and account for DST correctly.
create or replace function public.work_session_daily_totals(p_workspace_id uuid, p_from date, p_to date)
returns table(day date, seconds numeric)
language sql stable security invoker set search_path = ''
as $$
  select d.day::date,
    sum(extract(epoch from (
      least(s.stopped_at, (d.day::date + 1)::timestamp at time zone 'Europe/Amsterdam')
      - greatest(s.started_at, d.day::date::timestamp at time zone 'Europe/Amsterdam')
    ))) as seconds
  from pg_catalog.generate_series(p_from::timestamp, (p_to - 1)::timestamp, interval '1 day') d(day)
  join public.work_sessions s on s.workspace_id = p_workspace_id and s.user_id = auth.uid()
    and s.stopped_at is not null
    and s.started_at < (d.day::date + 1)::timestamp at time zone 'Europe/Amsterdam'
    and s.stopped_at > d.day::date::timestamp at time zone 'Europe/Amsterdam'
  where p_to > p_from and p_to <= p_from + 366
  group by d.day order by d.day desc;
$$;

create or replace function public.work_session_history(p_workspace_id uuid, p_from date, p_to date, p_offset integer default 0)
returns setof public.work_sessions
language sql stable security invoker set search_path = ''
as $$
  select * from public.work_sessions s
  where s.workspace_id = p_workspace_id and s.user_id = auth.uid() and s.stopped_at is not null
    and s.started_at < p_to::timestamp at time zone 'Europe/Amsterdam'
    and s.stopped_at > p_from::timestamp at time zone 'Europe/Amsterdam'
  order by s.started_at desc, s.id
  limit 21 offset greatest(p_offset, 0);
$$;

revoke all on function public.start_work_session(uuid, text) from public, anon;
revoke all on function public.stop_work_session(uuid) from public, anon;
revoke all on function public.work_session_daily_totals(uuid, date, date) from public, anon;
revoke all on function public.work_session_history(uuid, date, date, integer) from public, anon;
grant execute on function public.start_work_session(uuid, text) to authenticated;
grant execute on function public.stop_work_session(uuid) to authenticated;
grant execute on function public.work_session_daily_totals(uuid, date, date) to authenticated;
grant execute on function public.work_session_history(uuid, date, date, integer) to authenticated;

commit;
