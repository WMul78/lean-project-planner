begin;

create or replace function public.planning_progress(p_project_ids uuid[])
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with task_minutes as (
    select te.todo_id,
      sum(te.minutes) as planned,
      coalesce(sum(te.minutes) filter (
        where te.entry_date < (now() at time zone 'Europe/Amsterdam')::date
      ), 0) as elapsed
    from public.time_entries te
    where te.project_id = any(p_project_ids)
    group by te.todo_id
  )
  select jsonb_build_object(
    'asOf', (now() at time zone 'Europe/Amsterdam')::date,
    'total', coalesce(sum(planned), 0),
    'tasks', coalesce(jsonb_object_agg(todo_id, jsonb_build_object(
      'planned', planned, 'elapsed', elapsed
    )) filter (where todo_id is not null), '{}'::jsonb)
  )
  from task_minutes;
$$;

revoke all on function public.planning_progress(uuid[]) from public, anon;
grant execute on function public.planning_progress(uuid[]) to authenticated;

notify pgrst, 'reload schema';
commit;
