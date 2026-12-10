-- Aplica en una sola transacción las ediciones del CV destinadas a Mi perfil.
-- Requiere la migración v14 para el correo de contacto.
begin;

create or replace function public.apply_current_user_cv_profile_changes(p_changes jsonb)
returns jsonb language plpgsql security invoker set search_path = public as $$
declare
  v_user uuid := auth.uid();
  v_profile public.profiles;
  v_work public.work_experience;
  v_academic public.academic_background;
  v_change jsonb;
  v_id uuid;
  v_skill_field text;
  v_skill_change jsonb;
  v_skills text[];
begin
  if v_user is null then raise exception 'authentication required' using errcode = '42501'; end if;

  select * into strict v_profile from public.profiles where id = v_user for update;
  v_profile := jsonb_populate_record(v_profile, p_changes->'profile');

  for v_skill_field, v_skill_change in select * from jsonb_each(p_changes->'skills')
  loop
    v_skills := case v_skill_field when 'technical_skills' then v_profile.technical_skills else v_profile.soft_skills end;
    v_skills := array(
      select skill from unnest(v_skills) as existing(skill)
      where not exists (
        select from jsonb_array_elements_text(v_skill_change->'remove') as removed(value)
        where lower(regexp_replace(btrim(skill), '\s+', ' ', 'g')) = lower(regexp_replace(btrim(value), '\s+', ' ', 'g'))
      )
    );
    v_skills := v_skills || array(
      select value from jsonb_array_elements_text(v_skill_change->'add') as added(value)
      where not exists (
        select from unnest(v_skills) as existing(skill)
        where lower(regexp_replace(btrim(skill), '\s+', ' ', 'g')) = lower(regexp_replace(btrim(value), '\s+', ' ', 'g'))
      )
    );
    case v_skill_field
      when 'technical_skills' then v_profile.technical_skills := v_skills;
      when 'soft_skills' then v_profile.soft_skills := v_skills;
      else raise exception 'invalid skill collection' using errcode = '23514';
    end case;
  end loop;

  update public.profiles set
    first_name = v_profile.first_name, last_name = v_profile.last_name,
    contact_email = v_profile.contact_email, phone = v_profile.phone, location = v_profile.location,
    linkedin = v_profile.linkedin, portfolio = v_profile.portfolio, bio = v_profile.bio,
    technical_skills = v_profile.technical_skills, soft_skills = v_profile.soft_skills,
    updated_at = now()
    where id = v_user returning * into v_profile;

  delete from public.work_experience where profile_id = v_user
    and id in (select value::uuid from jsonb_array_elements_text(p_changes#>'{work,remove}'));
  for v_change in select value from jsonb_array_elements(p_changes#>'{work,upsert}')
  loop
    v_id := (v_change->>'id')::uuid;
    select * into v_work from public.work_experience where id = v_id and profile_id = v_user for update;
    if not found and not (v_change->>'is_new')::boolean then
      raise exception 'work experience unavailable' using errcode = '40001';
    end if;
    v_work := jsonb_populate_record(v_work, v_change->'fields');
    if nullif(btrim(v_work.role), '') is null or nullif(btrim(v_work.company), '') is null
      or v_work.start_date is null or v_work.end_date < v_work.start_date then
      raise exception 'invalid work experience' using errcode = '23514';
    end if;
    insert into public.work_experience(id, profile_id, role, company, start_date, end_date, description, achievements)
      values (v_id, v_user, v_work.role, v_work.company, v_work.start_date, v_work.end_date, coalesce(v_work.description, ''), coalesce(v_work.achievements, '{}'))
      on conflict (id) do update set
        role = excluded.role, company = excluded.company, start_date = excluded.start_date, end_date = excluded.end_date,
        description = excluded.description, achievements = excluded.achievements
      where work_experience.profile_id = v_user;
  end loop;

  delete from public.academic_background where profile_id = v_user
    and id in (select value::uuid from jsonb_array_elements_text(p_changes#>'{academic,remove}'));
  for v_change in select value from jsonb_array_elements(p_changes#>'{academic,upsert}')
  loop
    v_id := (v_change->>'id')::uuid;
    select * into v_academic from public.academic_background where id = v_id and profile_id = v_user for update;
    if not found and not (v_change->>'is_new')::boolean then
      raise exception 'academic record unavailable' using errcode = '40001';
    end if;
    v_academic := jsonb_populate_record(v_academic, v_change->'fields');
    if nullif(btrim(v_academic.degree), '') is null or nullif(btrim(v_academic.institution), '') is null
      or v_academic.start_date is null or v_academic.end_date < v_academic.start_date then
      raise exception 'invalid academic record' using errcode = '23514';
    end if;
    insert into public.academic_background(id, profile_id, degree, institution, start_date, end_date, description)
      values (v_id, v_user, v_academic.degree, v_academic.institution, v_academic.start_date, v_academic.end_date, v_academic.description)
      on conflict (id) do update set
        degree = excluded.degree, institution = excluded.institution, start_date = excluded.start_date,
        end_date = excluded.end_date, description = excluded.description
      where academic_background.profile_id = v_user;
  end loop;

  return jsonb_build_object(
    'profile', to_jsonb(v_profile),
    'work', (select coalesce(jsonb_agg(w order by w.start_date desc), '[]') from public.work_experience w where w.profile_id = v_user),
    'academic', (select coalesce(jsonb_agg(a order by a.start_date desc), '[]') from public.academic_background a where a.profile_id = v_user)
  );
end;
$$;

revoke all on function public.apply_current_user_cv_profile_changes(jsonb) from public;
grant execute on function public.apply_current_user_cv_profile_changes(jsonb) to authenticated;
notify pgrst, 'reload schema';
commit;
