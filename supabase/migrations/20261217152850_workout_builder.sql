-- The plan, saved workouts and assigned sessions must agree on exercise format.
alter table public.workout_template_exercises
  add column group_type text,
  add column tempo text,
  drop constraint workout_template_exercises_exercise_role_check,
  add constraint workout_template_exercises_exercise_role_check
    check (exercise_role in ('main','secondary','accessory','variation','warmup','cooldown','finisher'));

-- A cross-day move has to save both orders or neither. Only the changed days
-- are submitted. Compare their original snapshots under lock before writing.
create function public.save_builder_days(p_program uuid, p_before jsonb, p_after jsonb)
returns integer language plpgsql security invoker set search_path = '' as $$
declare
  d jsonb;
  b public.workout_blocks;
  prior uuid[] := '{}';
  kept uuid[] := '{}';
  n int;
begin
  if not exists (select 1 from public.profiles where id=auth.uid() and role='coach') then
    raise exception 'Coach required';
  end if;
  perform 1 from public.programs where id=p_program and coach_id=auth.uid() for update;
  if not found then raise exception 'Program unavailable'; end if;
  if jsonb_typeof(p_before) is distinct from 'array' or jsonb_typeof(p_after) is distinct from 'array'
    then raise exception 'Invalid program changes'; end if;

  for d in select value from jsonb_array_elements(p_before) loop
    select * into b from public.workout_blocks where id=(d->>'id')::uuid and program_id=p_program for update;
    if not found or not (to_jsonb(b) @> (d - 'block_exercises')) then
      raise exception 'A day changed elsewhere. Refresh and review your draft.';
    end if;
    perform 1 from public.block_exercises where block_id=b.id for update;
    get diagnostics n = row_count;
    if n is distinct from jsonb_array_length(d->'block_exercises') or exists (
      select 1 from public.block_exercises e where e.block_id=b.id and not exists (
        select 1 from jsonb_array_elements(d->'block_exercises') x
        where x->>'id'=e.id::text and to_jsonb(e) @> x
      )
    ) then raise exception 'Exercises changed elsewhere. Refresh and review your draft.'; end if;
    prior := array_append(prior,b.id);
  end loop;

  -- No other tables reference block_exercises. Retaining their UUIDs keeps
  -- moved exercises identifiable and duplicate IDs abort the transaction.
  delete from public.block_exercises where block_id=any(prior);
  for d in select value from jsonb_array_elements(p_after) loop
    b := jsonb_populate_record(null::public.workout_blocks,d);
    if b.id is null or b.id=any(kept) or coalesce(b.week_number,0)<1 or nullif(trim(b.name),'') is null
      or jsonb_typeof(d->'block_exercises') is distinct from 'array' then
      raise exception 'Check the day name and exercises.';
    end if;
    if b.id=any(prior) then
      update public.workout_blocks set name=b.name,day_label=b.day_label,day_of_week=b.day_of_week,
        week_number=b.week_number,order_index=b.order_index,group_types=b.group_types,
        description=b.description,updated_at=now()
        where id=b.id and program_id=p_program;
      if not found then raise exception 'Could not update day'; end if;
    else
      insert into public.workout_blocks (id,program_id,name,day_label,day_of_week,week_number,
        order_index,group_types,description,block_label,workout_type,difficulty,estimated_duration_mins)
      values (b.id,p_program,b.name,b.day_label,b.day_of_week,b.week_number,b.order_index,
        coalesce(b.group_types,'{}'),b.description,b.block_label,coalesce(b.workout_type,'strength'),b.difficulty,b.estimated_duration_mins);
    end if;
    kept := array_append(kept,b.id);
    if exists (select 1 from jsonb_array_elements(d->'block_exercises') e
        where coalesce((e->>'sets')::int,0)<1 or ((e->>'rest_seconds')::int < 0)
          or (e->>'tracking_type'='time' and coalesce((e->>'duration_seconds')::int,0)<1)
          or (e->>'exercise_id' is null and not coalesce((e->>'is_open_slot')::boolean,false)))
      then raise exception 'Check sets, timing and exercise selections.'; end if;
    insert into public.block_exercises
      select (jsonb_populate_record(null::public.block_exercises,
        '{"block_type":"standard","weight_unit":"lbs","set_details":[],"tracking_type":"reps","is_open_slot":false,"reps":""}'::jsonb
        || e.value || jsonb_build_object('block_id',b.id,'order_index',e.ordinality-1))).*
      from jsonb_array_elements(d->'block_exercises') with ordinality e;
  end loop;
  delete from public.workout_blocks where program_id=p_program and id=any(prior) and not (id=any(kept));
  return cardinality(kept);
end $$;

-- A saved workout and its exercises are written in one transaction.
create function public.save_builder_template(p_id uuid, p_template jsonb, p_rows jsonb)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare
  t public.workout_templates;
  result uuid;
begin
  if not exists (select 1 from public.profiles where id=auth.uid() and role='coach')
    then raise exception 'Coach required'; end if;
  t := jsonb_populate_record(null::public.workout_templates,p_template);
  if nullif(trim(t.title),'') is null or coalesce(jsonb_array_length(p_rows),0)=0
    then raise exception 'Choose a title and at least one exercise.'; end if;
  if p_id is null then
    insert into public.workout_templates (coach_id,title,category,difficulty,description,notes_coach,estimated_minutes,tags)
      values (auth.uid(),t.title,t.category,t.difficulty,t.description,t.notes_coach,t.estimated_minutes,t.tags)
      returning id into result;
  else
    update public.workout_templates set title=t.title,category=t.category,difficulty=t.difficulty,
      description=t.description,notes_coach=t.notes_coach,estimated_minutes=t.estimated_minutes,tags=t.tags,updated_at=now()
      where id=p_id and coach_id=auth.uid() returning id into result;
    if result is null then raise exception 'Workout unavailable'; end if;
    delete from public.workout_template_exercises where template_id=result;
  end if;
  insert into public.workout_template_exercises
    select (jsonb_populate_record(null::public.workout_template_exercises,
      '{"exercise_role":"main","tracking_type":"reps","is_open_slot":false}'::jsonb
      || e.value || jsonb_build_object('id',gen_random_uuid(),'template_id',result,'order_index',e.ordinality-1))).*
    from jsonb_array_elements(p_rows) with ordinality e;
  return result;
end $$;

-- Only schedule days the coach placed. A failed exercise insert must also
-- roll back any replacements, so a client's existing calendar stays intact.
create function public.schedule_builder_program(p_program uuid, p_start date, p_replace boolean)
returns integer language plpgsql security invoker set search_path = '' as $$
declare
  client uuid;
  b public.workout_blocks;
  scheduled date;
  session_key uuid;
  total int := 0;
begin
  if p_start is null or not exists (select 1 from public.profiles where id=auth.uid() and role='coach')
    then raise exception 'Choose a start date as a coach.'; end if;
  select p.client_id into client from public.programs p join public.clients c on c.id=p.client_id
    where p.id=p_program and p.coach_id=auth.uid() and c.coach_id=auth.uid() for update of p;
  if client is null then raise exception 'Client program unavailable'; end if;
  if p_replace then
    delete from public.workout_sessions where program_id=p_program and client_id=client
      and coach_id=auth.uid() and status='assigned' and started_at is null and completed_at is null;
  end if;
  for b in select * from public.workout_blocks w where w.program_id=p_program and w.week_number>0
      and w.day_of_week in ('Mon','Tue','Wed','Thu','Fri','Sat','Sun')
      and exists(select 1 from public.block_exercises e where e.block_id=w.id)
      order by week_number,order_index loop
    scheduled := p_start - extract(isodow from p_start)::int + (b.week_number - 1)*7
      + array_position(array['Mon','Tue','Wed','Thu','Fri','Sat','Sun'],b.day_of_week);
    insert into public.workout_sessions (client_id,coach_id,program_id,block_id,title,status,
      date,scheduled_date,week_number,day_label)
      values (client,auth.uid(),p_program,b.id,coalesce(b.day_label,b.name),'assigned',
        scheduled,scheduled,b.week_number,b.day_of_week) returning id into session_key;
    insert into public.session_exercises (session_id,exercise_id,exercise_name,order_index,
        sets_prescribed,reps_prescribed,weight_prescribed,rest_seconds,notes_coach,exercise_role,
        tracking_type,duration_seconds,is_open_slot,slot_constraint,slot_filter_type,slot_filter_value,
        superset_group,group_type,rpe,tempo,tut,progression_note)
      select session_key,e.exercise_id,coalesce(x.name,e.slot_constraint,''),coalesce(e.order_index,0),
        e.sets,e.reps,e.target_weight,e.rest_seconds,e.notes,coalesce(e.exercise_role,'main'),
        coalesce(e.tracking_type,'reps'),e.duration_seconds,coalesce(e.is_open_slot,false),e.slot_constraint,
        e.slot_filter_type,e.slot_filter_value,e.superset_group,coalesce(b.group_types->>e.superset_group,'straight'),
        e.rpe,e.tempo,e.tut,e.progression_note
      from public.block_exercises e left join public.exercises x on x.id=e.exercise_id
      where e.block_id=b.id order by e.order_index;
    if not found then raise exception 'No exercises available for %', b.name; end if;
    total := total+1;
  end loop;
  if total=0 then raise exception 'Assign a weekday to a workout with exercises first.'; end if;
  return total;
end $$;

revoke all on function public.save_builder_days(uuid,jsonb,jsonb), public.save_builder_template(uuid,jsonb,jsonb),
 public.schedule_builder_program(uuid,date,boolean) from public, anon;
grant execute on function public.save_builder_days(uuid,jsonb,jsonb), public.save_builder_template(uuid,jsonb,jsonb),
 public.schedule_builder_program(uuid,date,boolean) to authenticated;
