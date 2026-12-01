create table app_private.notification_settings (
  team_id uuid primary key references public.teams(id),
  new_event_enabled boolean not null default false,
  changes_enabled boolean not null default false,
  changes_audience text not null default 'going_maybe' check (changes_audience in ('all', 'going_maybe')),
  rsvp_enabled boolean not null default false,
  rsvp_hours integer not null default 24 check (rsvp_hours between 1 and 168),
  rsvp_audience text not null default 'unanswered' check (rsvp_audience in ('all', 'unanswered', 'going_maybe')),
  unpaid_enabled boolean not null default false,
  unpaid_after_days integer not null default 7 check (unpaid_after_days between 1 and 90),
  unpaid_repeat_days integer not null default 7 check (unpaid_repeat_days between 1 and 30),
  unpaid_hour integer not null default 9 check (unpaid_hour between 0 and 23),
  updated_at timestamptz not null default now()
);
create table app_private.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams(id),
  auth_user_id uuid not null references auth.users(id) on delete cascade,
  member_id uuid not null references public.members(id),
  endpoint text not null unique check (length(endpoint) between 20 and 4096),
  p256dh text not null,
  auth_key text not null,
  enabled boolean not null default true,
  enabled_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index push_subscriptions_member on app_private.push_subscriptions(team_id, member_id) where enabled;
create index push_subscriptions_user on app_private.push_subscriptions(auth_user_id);
create table app_private.push_jobs (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams(id),
  member_id uuid not null references public.members(id),
  kind text not null check (kind in ('new_event', 'event_change', 'rsvp', 'unpaid', 'announcement', 'test')),
  audience text not null check (audience in ('all', 'going_maybe', 'unanswered', 'unpaid')),
  event_id uuid references public.events(id),
  message text not null check (length(message) between 1 and 500),
  dedupe_key text not null,
  created_by uuid references public.members(id),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '24 hours',
  unique (team_id, member_id, dedupe_key)
);
create index push_jobs_inbox on app_private.push_jobs(team_id, member_id, created_at desc);
create index push_jobs_expiry on app_private.push_jobs(expires_at);
create table app_private.push_deliveries (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references app_private.push_jobs(id),
  subscription_id uuid not null references app_private.push_subscriptions(id),
  status text not null default 'pending' check (status in ('pending', 'processing', 'sent', 'failed', 'cancelled')),
  attempts integer not null default 0,
  available_at timestamptz not null default now(),
  lease_token uuid,
  leased_until timestamptz,
  status_code integer,
  unique(job_id, subscription_id)
);
create index push_deliveries_pending on app_private.push_deliveries(available_at) where status in ('pending', 'processing');
alter table app_private.notification_settings enable row level security;
alter table app_private.push_subscriptions enable row level security;
alter table app_private.push_jobs enable row level security;
alter table app_private.push_deliveries enable row level security;
revoke all on app_private.notification_settings, app_private.push_subscriptions, app_private.push_jobs, app_private.push_deliveries from public, anon, authenticated;

create function app_private.notification_member(target_team_id uuid, admin_only boolean default false)
returns uuid language plpgsql stable security definer set search_path = '' as $$
declare selected uuid := public.current_member_id();
begin
  if auth.uid() is null or not public.has_current_device_access(target_team_id) or not exists (
    select 1 from public.members where id = selected and team_id = target_team_id and membership_status = 'Active'
  ) then raise exception 'Approved active member profile required'; end if;
  if admin_only and not public.is_admin(target_team_id) then raise exception 'Admin permission required'; end if;
  return selected;
end;
$$;

create function app_private.live_push_devices(target_team_id uuid)
returns setof app_private.push_subscriptions language sql stable set search_path = '' as $$
  select s.* from app_private.push_subscriptions s
  join public.members m on m.id = s.member_id and m.team_id = s.team_id and m.membership_status = 'Active'
  join public.member_device_links l on l.member_id = s.member_id and l.auth_user_id = s.auth_user_id and l.unlinked_at is null
  join public.team_settings t on t.team_id = s.team_id
  where s.team_id = target_team_id and s.enabled and exists (
    select 1 from public.device_access a where a.team_id = s.team_id and a.auth_user_id = s.auth_user_id and a.revoked_at is null and a.access_version = t.access_version
  );
$$;

create function app_private.push_recipients(target_team_id uuid, p_audience text, p_event_id uuid)
returns setof uuid language sql stable set search_path = '' as $$
  select distinct s.member_id from app_private.live_push_devices(target_team_id) s
  join public.members m on m.id = s.member_id
  where p_audience = 'all'
    or (p_audience = 'unanswered' and not exists (select 1 from public.attendance a where a.event_id = p_event_id and a.member_id = m.id))
    or (p_audience = 'going_maybe' and exists (select 1 from public.attendance a where a.event_id = p_event_id and a.member_id = m.id and a.rsvp_status in ('Going', 'Maybe')))
    or (p_audience = 'unpaid' and m.practice_payment_rule <> 'Exempt' and public.practice_payment_amount(m) > 0 and exists (
      select 1 from public.events e join public.attendance a on a.event_id = e.id and a.member_id = m.id and a.rsvp_status = 'Going'
      where e.team_id = target_team_id and e.title ilike 'Practice%' and e.event_type = 'Football' and e.status not in ('Draft', 'Cancelled')
        and e.event_date < (now() at time zone 'Europe/Copenhagen')::date
        and (p_event_id is null or e.id = p_event_id)
        and not exists (select 1 from public.practice_payments p where p.event_id = e.id and p.member_id = m.id)
    ));
$$;

create function app_private.notification_state(target_team_id uuid, p_endpoint text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare selected uuid := app_private.notification_member(target_team_id); admin boolean := public.is_admin(target_team_id);
begin
  return jsonb_build_object(
    'canManage', admin,
    'deviceEnabled', exists(select 1 from app_private.live_push_devices(target_team_id) where auth_user_id = auth.uid() and member_id = selected and endpoint = p_endpoint),
    'settings', case when admin then coalesce((select to_jsonb(s) - 'team_id' - 'updated_at' from app_private.notification_settings s where s.team_id = target_team_id),
      '{"new_event_enabled":false,"changes_enabled":false,"changes_audience":"going_maybe","rsvp_enabled":false,"rsvp_hours":24,"rsvp_audience":"unanswered","unpaid_enabled":false,"unpaid_after_days":7,"unpaid_repeat_days":7,"unpaid_hour":9}'::jsonb) else null end,
    'subscribedMembers', case when admin then (select count(distinct member_id) from app_private.live_push_devices(target_team_id)) else 0 end,
    'events', case when admin then coalesce((select jsonb_agg(to_jsonb(e) order by e.event_date) from (
      select id, title, event_date from public.events where team_id = target_team_id and status not in ('Draft', 'Cancelled') and event_date >= (now() at time zone 'Europe/Copenhagen')::date order by event_date limit 50
    ) e), '[]'::jsonb) else '[]'::jsonb end,
    'inbox', coalesce((select jsonb_agg(to_jsonb(j) order by j."createdAt" desc) from (
      select id, message, kind, event_id as "eventId", created_at as "createdAt" from app_private.push_jobs where team_id = target_team_id and member_id = selected order by created_at desc limit 20
    ) j), '[]'::jsonb)
  );
end;
$$;

create function app_private.save_device_push(target_team_id uuid, p_endpoint text, p_p256dh text, p_auth text)
returns void language plpgsql security definer set search_path = '' as $$
declare selected uuid := app_private.notification_member(target_team_id); saved uuid;
begin
  if length(p_endpoint) > 4096 or p_endpoint !~ '^https://(fcm\.googleapis\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)*push\.services\.mozilla\.com|([a-z0-9-]+\.)+notify\.windows\.com)/'
    or p_p256dh !~ '^[A-Za-z0-9_-]{87}=?$' or p_auth !~ '^[A-Za-z0-9_-]{22}={0,2}$' then raise exception 'Invalid push subscription'; end if;
  insert into app_private.push_subscriptions(team_id, auth_user_id, member_id, endpoint, p256dh, auth_key)
  values(target_team_id, auth.uid(), selected, p_endpoint, p_p256dh, p_auth)
  on conflict(endpoint) do update set auth_user_id = excluded.auth_user_id, member_id = excluded.member_id, enabled = true, enabled_at = now()
  where app_private.push_subscriptions.team_id = excluded.team_id and (
    app_private.push_subscriptions.auth_user_id = auth.uid() or (app_private.push_subscriptions.p256dh = excluded.p256dh and app_private.push_subscriptions.auth_key = excluded.auth_key)
  ) returning id into saved;
  if saved is null then raise exception 'Device subscription belongs to another session'; end if;
end;
$$;
create function app_private.disable_device_push(target_team_id uuid, p_endpoint text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app_private.notification_member(target_team_id);
  update app_private.push_subscriptions set enabled = false where team_id = target_team_id and auth_user_id = auth.uid() and endpoint = p_endpoint;
end;
$$;
create function app_private.unlink_device_push()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.unlinked_at is not null and old.unlinked_at is null then
    update app_private.push_subscriptions set enabled = false where auth_user_id = old.auth_user_id and member_id = old.member_id;
  end if;
  return new;
end;
$$;
create trigger unlink_device_push after update of unlinked_at on public.member_device_links for each row execute function app_private.unlink_device_push();

create function app_private.save_notification_settings(target_team_id uuid, p_settings jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app_private.notification_member(target_team_id, true);
  insert into app_private.notification_settings(team_id) values(target_team_id) on conflict do nothing;
  update app_private.notification_settings set
    new_event_enabled = (p_settings->>'new_event_enabled')::boolean,
    changes_enabled = (p_settings->>'changes_enabled')::boolean,
    changes_audience = p_settings->>'changes_audience',
    rsvp_enabled = (p_settings->>'rsvp_enabled')::boolean,
    rsvp_hours = (p_settings->>'rsvp_hours')::integer,
    rsvp_audience = p_settings->>'rsvp_audience',
    unpaid_enabled = (p_settings->>'unpaid_enabled')::boolean,
    unpaid_after_days = (p_settings->>'unpaid_after_days')::integer,
    unpaid_repeat_days = (p_settings->>'unpaid_repeat_days')::integer,
    unpaid_hour = (p_settings->>'unpaid_hour')::integer,
    updated_at = now()
  where team_id = target_team_id;
end;
$$;

create function app_private.queue_team_announcement(target_team_id uuid, p_audience text, p_event_id uuid, p_message text, p_request_id uuid, p_preview boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare selected uuid := app_private.notification_member(target_team_id, true); recipients integer;
begin
  if p_audience is null or p_audience not in ('all','unanswered','going_maybe','unpaid') then raise exception 'Invalid audience'; end if;
  if p_message is null or length(btrim(p_message)) not between 1 and 500 then raise exception 'Message must be between 1 and 500 characters'; end if;
  if (p_event_id is not null and not exists(select 1 from public.events where id = p_event_id and team_id = target_team_id and status not in ('Draft','Cancelled')))
    or (p_audience in ('unanswered','going_maybe') and p_event_id is null) then raise exception 'Select a team event'; end if;
  select count(*) into recipients from app_private.push_recipients(target_team_id, p_audience, p_event_id);
  if p_preview then return jsonb_build_object('recipients', recipients); end if;
  if p_request_id is null then raise exception 'Request ID is required'; end if;
  perform pg_advisory_xact_lock(hashtextextended(target_team_id::text, 0));
  if exists(select 1 from app_private.push_jobs where team_id = target_team_id and dedupe_key = 'manual:' || p_request_id) then
    return jsonb_build_object('recipients', (select count(*) from app_private.push_jobs where team_id = target_team_id and dedupe_key = 'manual:' || p_request_id));
  end if;
  if (select count(distinct dedupe_key) from app_private.push_jobs where team_id = target_team_id and kind = 'announcement' and created_at > now() - interval '1 minute') >= 3 then raise exception 'Please wait before sending another announcement'; end if;
  insert into app_private.push_jobs(team_id, member_id, kind, audience, event_id, message, dedupe_key, created_by)
  select target_team_id, id, 'announcement', p_audience, p_event_id, btrim(p_message), 'manual:' || p_request_id, selected
  from app_private.push_recipients(target_team_id, p_audience, p_event_id) id on conflict do nothing;
  return jsonb_build_object('recipients', recipients);
end;
$$;
create function app_private.queue_test_push(target_team_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare selected uuid := app_private.notification_member(target_team_id);
begin
  if not exists(select 1 from app_private.live_push_devices(target_team_id) where member_id = selected and auth_user_id = auth.uid()) then raise exception 'Enable notifications on this device first'; end if;
  if (select count(*) from app_private.push_jobs where team_id = target_team_id and member_id = selected and kind = 'test' and created_at > now() - interval '1 minute') >= 3 then raise exception 'Please wait before another test'; end if;
  insert into app_private.push_jobs(team_id, member_id, kind, audience, message, dedupe_key, created_by)
  values(target_team_id, selected, 'test', 'all', 'Your team notifications are ready.', 'test:' || gen_random_uuid(), selected);
end;
$$;

create function app_private.enqueue_event_push()
returns trigger language plpgsql security definer set search_path = '' as $$
declare config app_private.notification_settings%rowtype; category text; audience text; message text;
begin
  if new.event_date < (now() at time zone 'Europe/Copenhagen')::date or new.status = 'Draft' then return new; end if;
  select * into config from app_private.notification_settings where team_id = new.team_id;
  if tg_op = 'INSERT' then
    if new.status = 'Cancelled' or not coalesce(config.new_event_enabled, false) then return new; end if;
    category := 'new_event'; audience := 'all'; message := 'A new team event is open.';
  elsif old.status = 'Draft' and new.status <> 'Cancelled' then
    if not coalesce(config.new_event_enabled, false) then return new; end if;
    category := 'new_event'; audience := 'all'; message := 'A new team event is open.';
  else
    if not coalesce(config.changes_enabled, false) or old.status = 'Draft' or
      row(old.title,old.event_date,old.start_time,old.location,old.pitch_type,old.rsvp_deadline,old.notes,old.status = 'Cancelled')
      is not distinct from row(new.title,new.event_date,new.start_time,new.location,new.pitch_type,new.rsvp_deadline,new.notes,new.status = 'Cancelled') then return new; end if;
    category := 'event_change'; audience := config.changes_audience;
    message := case when new.status = 'Cancelled' then 'A team event has been cancelled.' else 'A team event has changed.' end;
  end if;
  insert into app_private.push_jobs(team_id, member_id, kind, audience, event_id, message, dedupe_key)
  select new.team_id, id, category, audience, new.id, message,
    category || ':' || new.id || ':' || gen_random_uuid()
  from app_private.push_recipients(new.team_id, audience, new.id) id;
  return new;
end;
$$;
create trigger enqueue_event_push after insert or update on public.events for each row execute function app_private.enqueue_event_push();

create function app_private.enqueue_due_push()
returns void language plpgsql security definer set search_path = '' as $$
declare config app_private.notification_settings%rowtype; e public.events%rowtype; today date := (now() at time zone 'Europe/Copenhagen')::date;
begin
  for config in select * from app_private.notification_settings where rsvp_enabled or unpaid_enabled loop
    if config.rsvp_enabled then
      for e in select * from public.events where team_id = config.team_id and status not in ('Draft','Cancelled','Completed')
        and event_date >= today and rsvp_deadline > now() and rsvp_deadline <= now() + make_interval(hours => config.rsvp_hours) loop
        insert into app_private.push_jobs(team_id,member_id,kind,audience,event_id,message,dedupe_key,expires_at)
        select e.team_id,id,'rsvp',config.rsvp_audience,e.id,'Please check your RSVP before the deadline.',
          'rsvp:' || e.id || ':' || e.rsvp_deadline || ':' || config.rsvp_hours, e.rsvp_deadline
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

create function app_private.push_job_valid(p_job app_private.push_jobs)
returns boolean language sql stable set search_path = '' as $$
  select p_job.expires_at > now()
    and (p_job.kind in ('announcement','test') or exists(select 1 from app_private.notification_settings s where s.team_id = p_job.team_id and
      case p_job.kind when 'new_event' then s.new_event_enabled when 'event_change' then s.changes_enabled when 'rsvp' then s.rsvp_enabled when 'unpaid' then s.unpaid_enabled else false end))
    and exists(select 1 from app_private.push_recipients(p_job.team_id,p_job.audience,p_job.event_id) id where id = p_job.member_id)
    and (p_job.kind not in ('new_event','rsvp') or exists(select 1 from public.events where id = p_job.event_id and status not in ('Draft','Cancelled','Completed')));
$$;

create function app_private.claim_push_deliveries()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare claimed jsonb;
begin
  perform app_private.enqueue_due_push();
  insert into app_private.push_deliveries(job_id,subscription_id)
  select j.id,s.id from app_private.push_jobs j cross join lateral app_private.live_push_devices(j.team_id) s
  where j.member_id = s.member_id and s.enabled_at <= j.created_at and app_private.push_job_valid(j)
  on conflict do nothing;
  with picked as (
    select d.id from app_private.push_deliveries d join app_private.push_jobs j on j.id = d.job_id
    where d.attempts < 3 and d.available_at <= now() and (d.status = 'pending' or (d.status = 'processing' and d.leased_until < now()))
      and app_private.push_job_valid(j)
    order by d.available_at,d.id for update of d skip locked limit 20
  ), updated as (
    update app_private.push_deliveries d set status = 'processing', attempts = attempts + 1, lease_token = gen_random_uuid(), leased_until = now() + interval '3 minutes'
    from picked p where d.id = p.id returning d.id,d.lease_token
  ) select coalesce(jsonb_agg(to_jsonb(updated)), '[]'::jsonb) into claimed from updated;
  return claimed;
end;
$$;
create function app_private.push_delivery_target(p_delivery_id uuid, p_lease_token uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('endpoint',s.endpoint,'keys',jsonb_build_object('p256dh',s.p256dh,'auth',s.auth_key), 'jobId',j.id, 'kind',j.kind, 'eventId',j.event_id)
  from app_private.push_deliveries d join app_private.push_jobs j on j.id = d.job_id
  cross join lateral app_private.live_push_devices(j.team_id) s
  where d.id = p_delivery_id and d.lease_token = p_lease_token and d.status = 'processing' and d.leased_until > now()
    and s.id = d.subscription_id and s.member_id = j.member_id and s.enabled_at <= j.created_at and app_private.push_job_valid(j);
$$;
create function app_private.finish_push_delivery(p_delivery_id uuid, p_lease_token uuid, p_outcome text, p_status_code integer)
returns void language plpgsql security definer set search_path = '' as $$
declare subscription uuid;
begin
  if p_outcome not in ('sent','retry','gone','failed','cancelled') then raise exception 'Invalid delivery outcome'; end if;
  update app_private.push_deliveries set
    status = case when p_outcome = 'sent' then 'sent' when p_outcome = 'cancelled' then 'cancelled' when p_outcome = 'retry' and attempts < 3 then 'pending' else 'failed' end,
    available_at = now() + make_interval(mins => attempts * 5), status_code = p_status_code, leased_until = null
  where id = p_delivery_id and lease_token = p_lease_token and status = 'processing' returning subscription_id into subscription;
  if p_outcome = 'gone' and subscription is not null then update app_private.push_subscriptions set enabled = false where id = subscription; end if;
end;
$$;

-- Public invoker wrappers expose operations, never subscription endpoints or keys.
create function public.notification_state(target_team_id uuid, p_endpoint text) returns jsonb language sql stable security invoker set search_path = '' as $$ select app_private.notification_state(target_team_id,p_endpoint); $$;
create function public.save_device_push(target_team_id uuid,p_endpoint text,p_p256dh text,p_auth text) returns void language sql security invoker set search_path = '' as $$ select app_private.save_device_push(target_team_id,p_endpoint,p_p256dh,p_auth); $$;
create function public.disable_device_push(target_team_id uuid,p_endpoint text) returns void language sql security invoker set search_path = '' as $$ select app_private.disable_device_push(target_team_id,p_endpoint); $$;
create function public.save_notification_settings(target_team_id uuid,p_settings jsonb) returns void language sql security invoker set search_path = '' as $$ select app_private.save_notification_settings(target_team_id,p_settings); $$;
create function public.queue_team_announcement(target_team_id uuid,p_audience text,p_event_id uuid,p_message text,p_request_id uuid,p_preview boolean) returns jsonb language sql security invoker set search_path = '' as $$ select app_private.queue_team_announcement(target_team_id,p_audience,p_event_id,p_message,p_request_id,p_preview); $$;
create function public.queue_test_push(target_team_id uuid) returns void language sql security invoker set search_path = '' as $$ select app_private.queue_test_push(target_team_id); $$;
create function public.claim_push_deliveries() returns jsonb language sql security invoker set search_path = '' as $$ select app_private.claim_push_deliveries(); $$;
create function public.push_delivery_target(p_delivery_id uuid,p_lease_token uuid) returns jsonb language sql stable security invoker set search_path = '' as $$ select app_private.push_delivery_target(p_delivery_id,p_lease_token); $$;
create function public.finish_push_delivery(p_delivery_id uuid,p_lease_token uuid,p_outcome text,p_status_code integer) returns void language sql security invoker set search_path = '' as $$ select app_private.finish_push_delivery(p_delivery_id,p_lease_token,p_outcome,p_status_code); $$;

do $$
declare fn regprocedure;
begin
  for fn in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where (n.nspname = 'app_private' and p.proname in ('notification_member','live_push_devices','push_recipients','notification_state','save_device_push','disable_device_push','unlink_device_push','save_notification_settings','queue_team_announcement','queue_test_push','enqueue_event_push','enqueue_due_push','push_job_valid','claim_push_deliveries','push_delivery_target','finish_push_delivery'))
      or (n.nspname = 'public' and p.proname in ('notification_state','save_device_push','disable_device_push','save_notification_settings','queue_team_announcement','queue_test_push','claim_push_deliveries','push_delivery_target','finish_push_delivery')) loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
  end loop;
end;
$$;
grant execute on function app_private.notification_state(uuid,text), app_private.save_device_push(uuid,text,text,text), app_private.disable_device_push(uuid,text), app_private.save_notification_settings(uuid,jsonb), app_private.queue_team_announcement(uuid,text,uuid,text,uuid,boolean), app_private.queue_test_push(uuid) to authenticated;
grant execute on function public.notification_state(uuid,text), public.save_device_push(uuid,text,text,text), public.disable_device_push(uuid,text), public.save_notification_settings(uuid,jsonb), public.queue_team_announcement(uuid,text,uuid,text,uuid,boolean), public.queue_test_push(uuid) to authenticated;
grant usage on schema app_private to service_role;
grant execute on function app_private.claim_push_deliveries(), app_private.push_delivery_target(uuid,uuid), app_private.finish_push_delivery(uuid,uuid,text,integer) to service_role;
grant execute on function public.claim_push_deliveries(), public.push_delivery_target(uuid,uuid), public.finish_push_delivery(uuid,uuid,text,integer) to service_role;
