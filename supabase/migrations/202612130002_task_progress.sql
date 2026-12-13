begin;

-- NULL keeps the existing is_done flag as the fallback for older tasks.
alter table public.todos
  add column if not exists completion_percent smallint
    check (completion_percent between 0 and 100);

-- SUM includes both past and future planning entries. The caller's existing
-- time_entries policies govern which project planning entries they can read.
create or replace function public.project_schedule_totals(p_project_id uuid)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with task_minutes as (
    select te.todo_id, sum(te.minutes) as minutes
    from public.time_entries te
    where te.project_id = p_project_id
    group by te.todo_id
  )
  select jsonb_build_object(
    'total', coalesce(sum(minutes), 0),
    'tasks', coalesce(jsonb_object_agg(todo_id, minutes) filter (where todo_id is not null), '{}'::jsonb)
  )
  from task_minutes;
$$;

revoke all on function public.project_schedule_totals(uuid) from public, anon;
grant execute on function public.project_schedule_totals(uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
