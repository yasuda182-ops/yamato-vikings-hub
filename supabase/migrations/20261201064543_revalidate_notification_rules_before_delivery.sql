create index if not exists push_jobs_kind_date on app_private.push_jobs(team_id,kind,created_at desc);

create or replace function app_private.save_device_push(target_team_id uuid, p_endpoint text, p_p256dh text, p_auth text)
returns void language plpgsql security definer set search_path = '' as $$
declare selected uuid := app_private.notification_member(target_team_id); saved uuid;
begin
  if length(p_endpoint) > 4096 or p_endpoint !~ '^https://(fcm\.googleapis\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)*push\.services\.mozilla\.com|([a-z0-9-]+\.)+notify\.windows\.com)/'
    or p_p256dh !~ '^[A-Za-z0-9_-]{87}=?$' or p_auth !~ '^[A-Za-z0-9_-]{22}={0,2}$' then raise exception 'Invalid push subscription'; end if;
  insert into app_private.push_subscriptions(team_id, auth_user_id, member_id, endpoint, p256dh, auth_key)
  values(target_team_id, auth.uid(), selected, p_endpoint, p_p256dh, p_auth)
  on conflict(endpoint) do update set auth_user_id = excluded.auth_user_id, member_id = excluded.member_id, p256dh = excluded.p256dh, auth_key = excluded.auth_key, enabled = true, enabled_at = now()
  where app_private.push_subscriptions.team_id = excluded.team_id and (
    app_private.push_subscriptions.auth_user_id = auth.uid() or (app_private.push_subscriptions.p256dh = excluded.p256dh and app_private.push_subscriptions.auth_key = excluded.auth_key)
  ) returning id into saved;
  if saved is null then raise exception 'Device subscription belongs to another session'; end if;
end;
$$;

create or replace function app_private.enqueue_due_push()
returns void language plpgsql security definer set search_path = '' as $$
declare config app_private.notification_settings%rowtype; e public.events%rowtype; today date := (now() at time zone 'Europe/Copenhagen')::date;
begin
  for config in select * from app_private.notification_settings where rsvp_enabled or unpaid_enabled loop
    if config.rsvp_enabled then
      for e in select * from public.events where team_id = config.team_id and status not in ('Draft','Cancelled','Completed')
        and event_date >= today and rsvp_deadline > now() and rsvp_deadline <= now() + make_interval(hours => config.rsvp_hours) loop
        insert into app_private.push_jobs(team_id,member_id,kind,audience,event_id,message,dedupe_key,expires_at)
        select e.team_id,id,'rsvp',config.rsvp_audience,e.id,'Please check your RSVP before the deadline.',
          'rsvp:' || e.id || ':' || e.rsvp_deadline || ':' || config.rsvp_hours || ':' || config.rsvp_audience, e.rsvp_deadline
        from app_private.push_recipients(e.team_id,config.rsvp_audience,e.id) id on conflict do nothing;
      end loop;
    end if;
    if config.unpaid_enabled and extract(hour from now() at time zone 'Europe/Copenhagen')::integer = config.unpaid_hour then
      insert into app_private.push_jobs(team_id,member_id,kind,audience,message,dedupe_key)
      select config.team_id,m.id,'unpaid','unpaid','Please check your Practice payments in Team Hub.','unpaid:' || today
      from public.members m where m.id in (select app_private.push_recipients(config.team_id,'unpaid',null))
        and exists(select 1 from public.events practice join public.attendance a on a.event_id = practice.id and a.member_id = m.id and a.rsvp_status = 'Going'
          where practice.team_id = config.team_id and practice.title ilike 'Practice%' and practice.event_type = 'Football' and practice.status not in ('Draft','Cancelled')
            and practice.event_date + config.unpaid_after_days <= today
            and not exists(select 1 from public.practice_payments p where p.event_id = practice.id and p.member_id = m.id))
        and not exists(select 1 from app_private.push_jobs j where j.team_id = config.team_id and j.member_id = m.id and j.kind = 'unpaid' and j.created_at > now() - make_interval(days => config.unpaid_repeat_days))
      on conflict do nothing;
    end if;
  end loop;
end;
$$;

create or replace function app_private.push_job_valid(p_job app_private.push_jobs)
returns boolean language sql stable set search_path = '' as $$
  select p_job.expires_at > now()
    and (p_job.kind in ('announcement','test') or exists(select 1 from app_private.notification_settings s where s.team_id = p_job.team_id and
      case p_job.kind when 'new_event' then s.new_event_enabled when 'event_change' then s.changes_enabled when 'rsvp' then s.rsvp_enabled when 'unpaid' then s.unpaid_enabled else false end))
    and exists(select 1 from app_private.push_recipients(p_job.team_id,p_job.audience,p_job.event_id) id where id = p_job.member_id)
    and (p_job.kind <> 'event_change' or exists(select 1 from app_private.notification_settings s where s.team_id = p_job.team_id and s.changes_audience = p_job.audience))
    and (p_job.kind <> 'rsvp' or exists(select 1 from public.events e join app_private.notification_settings s on s.team_id = e.team_id
      where e.id = p_job.event_id and s.rsvp_audience = p_job.audience and e.rsvp_deadline > now() and e.rsvp_deadline <= now() + make_interval(hours => s.rsvp_hours)))
    and (p_job.kind <> 'unpaid' or exists(select 1 from public.events e join app_private.notification_settings s on s.team_id = e.team_id
      join public.attendance a on a.event_id = e.id and a.member_id = p_job.member_id and a.rsvp_status = 'Going'
      where e.team_id = p_job.team_id and e.title ilike 'Practice%' and e.event_type = 'Football' and e.status not in ('Draft','Cancelled')
        and e.event_date + s.unpaid_after_days <= (now() at time zone 'Europe/Copenhagen')::date
        and not exists(select 1 from public.practice_payments p where p.event_id = e.id and p.member_id = p_job.member_id)))
    and (p_job.kind not in ('new_event','rsvp') or exists(select 1 from public.events where id = p_job.event_id and status not in ('Draft','Cancelled','Completed')));
$$;

create or replace function app_private.claim_push_deliveries()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare claimed jsonb;
begin
  perform app_private.enqueue_due_push();
  insert into app_private.push_deliveries(job_id,subscription_id)
  select j.id,s.id from app_private.push_jobs j cross join lateral app_private.live_push_devices(j.team_id) s
  where j.expires_at > now() and j.member_id = s.member_id and s.enabled_at <= j.created_at and app_private.push_job_valid(j)
  on conflict do nothing;
  with picked as (
    select d.id from app_private.push_deliveries d join app_private.push_jobs j on j.id = d.job_id
    where j.expires_at > now() and d.attempts < 3 and d.available_at <= now() and (d.status = 'pending' or (d.status = 'processing' and d.leased_until < now()))
      and app_private.push_job_valid(j)
    order by d.available_at,d.id for update of d skip locked limit 20
  ), updated as (
    update app_private.push_deliveries d set status = 'processing', attempts = attempts + 1, lease_token = gen_random_uuid(), leased_until = now() + interval '3 minutes'
    from picked p where d.id = p.id returning d.id,d.lease_token
  ) select coalesce(jsonb_agg(to_jsonb(updated)), '[]'::jsonb) into claimed from updated;
  return claimed;
end;
$$;
