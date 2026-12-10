begin;

alter table public.cssmora_achievement_records
  add column organizer text check (length(btrim(organizer)) between 2 and 180);

-- Keep the existing submission function for authorized legacy clients.
-- The new overload writes the organizer in the same transaction as the report.
create function public.submit_cssmora_achievement_record(
  p_id uuid,
  p_competition_name text,
  p_competition_level text,
  p_competition_category text,
  p_participation_type text,
  p_award_title text,
  p_event_date date,
  p_contact_email text,
  p_certificate_path text,
  p_member_ids uuid[],
  p_organizer text
) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  v_result jsonb;
begin
  if p_organizer is null or length(btrim(p_organizer)) not between 2 and 180 then
    raise exception 'Isi nama instansi penyelenggara (2–180 karakter).';
  end if;

  v_result := public.submit_cssmora_achievement_record(
    p_id, p_competition_name, p_competition_level, p_competition_category,
    p_participation_type, p_award_title, p_event_date, p_contact_email,
    p_certificate_path, p_member_ids
  );

  update public.cssmora_achievement_records
  set organizer = btrim(p_organizer)
  where id = p_id;

  return v_result;
end;
$$;

revoke all on function public.submit_cssmora_achievement_record(uuid,text,text,text,text,text,date,text,text,uuid[],text)
  from public, anon, authenticated;
grant execute on function public.submit_cssmora_achievement_record(uuid,text,text,text,text,text,date,text,text,uuid[],text)
  to service_role;

commit;
