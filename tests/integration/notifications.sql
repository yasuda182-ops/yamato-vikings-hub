-- Run after annual-awards.sql in a rollback-only transaction; no push HTTP calls.
reset role;
update public.members set membership_status = 'Active' where id = pg_temp.award_id('player_member');
update public.device_access set revoked_at = null where auth_user_id = pg_temp.award_id('player');
set local role authenticated;
select pg_temp.award_login('owner');
select pg_temp.assert_award((public.notification_state(pg_temp.award_id('team'),null)->>'canManage')::boolean, 'Admin controls missing');
select pg_temp.assert_award(not (public.notification_state(pg_temp.award_id('team'),null)->'settings'->>'new_event_enabled')::boolean, 'Automatic notifications enabled by default');
select public.save_device_push(pg_temp.award_id('team'),'https://fcm.googleapis.com/notification-owner',repeat('B',87),repeat('a',22));
select pg_temp.award_login('player');
select public.save_device_push(pg_temp.award_id('team'),'https://fcm.googleapis.com/notification-player',repeat('C',87),repeat('b',22));
select pg_temp.assert_award((public.notification_state(pg_temp.award_id('team'),'https://fcm.googleapis.com/notification-player')->>'deviceEnabled')::boolean, 'Own device not enabled');
select pg_temp.assert_award(public.notification_state(pg_temp.award_id('team'),null)->'settings' = 'null'::jsonb, 'Member read Admin settings');
select pg_temp.award_rejected($q$select count(*) from app_private.push_subscriptions$q$,'permission denied');
select pg_temp.award_rejected($q$select public.claim_push_deliveries()$q$,'permission denied');
select pg_temp.award_rejected($q$select public.save_notification_settings(pg_temp.award_id('team'),'{}')$q$,'Admin permission');
select pg_temp.award_rejected($q$select public.queue_team_announcement(pg_temp.award_id('team'),'all',null,'Spoof',gen_random_uuid(),false)$q$,'Admin permission');
select pg_temp.award_rejected($q$select public.save_device_push(pg_temp.award_id('team'),'https://fcm.googleapis.com/notification-owner',repeat('X',87),repeat('x',22))$q$,'Device subscription');
select pg_temp.award_rejected($q$select public.save_device_push(pg_temp.award_id('team'),'https://localhost/private',repeat('B',87),repeat('a',22))$q$,'Invalid push');
select pg_temp.award_login('owner');
select set_config('test.notification_request',gen_random_uuid()::text,true);
select pg_temp.assert_award((public.notification_state(pg_temp.award_id('team'),'https://fcm.googleapis.com/notification-owner')->>'deviceEnabled')::boolean, 'Another member disabled this device');
select pg_temp.assert_award((public.queue_team_announcement(pg_temp.award_id('team'),'all',null,'Private team plan',null,true)->>'recipients')::integer = 2, 'Preview count incorrect');
select public.queue_team_announcement(pg_temp.award_id('team'),'all',null,'Private team plan',current_setting('test.notification_request')::uuid,false);
select public.queue_team_announcement(pg_temp.award_id('team'),'all',null,'Private team plan',current_setting('test.notification_request')::uuid,false);
reset role;
select pg_temp.assert_award((select count(*) = 2 from app_private.push_jobs where team_id = pg_temp.award_id('team')), 'Repeated send duplicated jobs');
do $$
declare s uuid := gen_random_uuid(); event_id uuid := gen_random_uuid(); practice_id uuid := gen_random_uuid();
begin
  insert into public.seasons(id,team_id,name,start_date,end_date) values(s,pg_temp.award_id('team'),'Push integration','2020-01-01','2099-12-31');
  perform set_config('test.award_push_event',event_id::text,true);
  perform set_config('test.award_push_practice',practice_id::text,true);
  insert into public.events(id,team_id,season_id,title,event_type,event_date,start_time,location,rsvp_deadline,status) values
    (event_id,pg_temp.award_id('team'),s,'Push fixture','Football',(now() at time zone 'Europe/Copenhagen')::date + 1,'18:00','Test',now() + interval '1 hour','Open'),
    (practice_id,pg_temp.award_id('team'),s,'Practice','Football',(now() at time zone 'Europe/Copenhagen')::date - 10,'18:00','Test',now() - interval '11 days','Completed');
  insert into public.attendance(event_id,member_id,rsvp_status) values(event_id,pg_temp.award_id('player_member'),'Going'),(practice_id,pg_temp.award_id('player_member'),'Going');
end;
$$;
set local role authenticated;
select pg_temp.award_login('owner');
select public.save_notification_settings(pg_temp.award_id('team'),jsonb_build_object(
  'new_event_enabled',true,'changes_enabled',true,'changes_audience','going_maybe','rsvp_enabled',true,'rsvp_hours',2,'rsvp_audience','unanswered',
  'unpaid_enabled',true,'unpaid_after_days',1,'unpaid_repeat_days',7,'unpaid_hour',extract(hour from now() at time zone 'Europe/Copenhagen')::integer));
reset role;
update public.events set location = 'Updated test' where id = pg_temp.award_id('push_event');
select pg_temp.assert_award((select count(*) = 1 from app_private.push_jobs where team_id = pg_temp.award_id('team') and kind = 'event_change' and member_id = pg_temp.award_id('player_member')), 'Event change audience incorrect');
select app_private.enqueue_due_push();
select app_private.enqueue_due_push();
select pg_temp.assert_award((select count(*) = 1 from app_private.push_jobs where team_id = pg_temp.award_id('team') and kind = 'rsvp' and member_id = pg_temp.award_id('owner_member')), 'RSVP targeting or dedup failed');
select pg_temp.assert_award((select count(*) = 1 from app_private.push_jobs where team_id = pg_temp.award_id('team') and kind = 'unpaid' and member_id = pg_temp.award_id('player_member')), 'Private unpaid targeting or dedup failed');
insert into public.events(team_id,season_id,title,event_type,event_date,start_time,location,rsvp_deadline,status)
select team_id,season_id,'New published event',event_type,event_date,start_time,location,rsvp_deadline,'Open' from public.events where id = pg_temp.award_id('push_event');
select pg_temp.assert_award((select count(*) = 2 from app_private.push_jobs where team_id = pg_temp.award_id('team') and kind = 'new_event'), 'New event notification missing');
update app_private.notification_settings set changes_audience = 'all', rsvp_audience = 'going_maybe', unpaid_after_days = 30 where team_id = pg_temp.award_id('team');
select pg_temp.assert_award(not exists(select 1 from app_private.push_jobs j where j.team_id = pg_temp.award_id('team') and j.kind in ('event_change','rsvp','unpaid') and app_private.push_job_valid(j)), 'Queued notifications ignored updated rules');
update app_private.notification_settings set changes_audience = 'going_maybe', rsvp_audience = 'unanswered', unpaid_after_days = 1 where team_id = pg_temp.award_id('team');
select pg_temp.assert_award((select count(*) = 3 from app_private.push_jobs j where j.team_id = pg_temp.award_id('team') and j.kind in ('event_change','rsvp','unpaid') and app_private.push_job_valid(j)), 'Eligible notifications did not recover');
set local role service_role;
select set_config('test.claimed_push',public.claim_push_deliveries()::text,true);
reset role;
do $$
declare d app_private.push_deliveries%rowtype;
begin
  select delivery.* into d from app_private.push_deliveries delivery join app_private.push_jobs j on j.id = delivery.job_id where j.team_id = pg_temp.award_id('team') and j.member_id = pg_temp.award_id('player_member') and j.kind = 'announcement' limit 1;
  perform set_config('test.delivery_id',d.id::text,true);
  perform set_config('test.delivery_lease',d.lease_token::text,true);
end;
$$;
set local role service_role;
select pg_temp.assert_award(public.push_delivery_target(current_setting('test.delivery_id')::uuid,current_setting('test.delivery_lease')::uuid) is not null, 'Valid delivery missing');
reset role;
update public.member_device_links set unlinked_at = now() where auth_user_id = pg_temp.award_id('player') and unlinked_at is null;
set local role service_role;
select pg_temp.assert_award(public.push_delivery_target(current_setting('test.delivery_id')::uuid,current_setting('test.delivery_lease')::uuid) is null, 'Old profile notification survived unlink');
select public.finish_push_delivery(current_setting('test.delivery_id')::uuid,current_setting('test.delivery_lease')::uuid,'cancelled',0);
reset role;
select pg_temp.assert_award((select bool_and(not enabled) from app_private.push_subscriptions where auth_user_id = pg_temp.award_id('player')), 'Unlinked subscriptions still enabled');
set local role authenticated;
select pg_temp.award_login('owner');
select public.disable_device_push(pg_temp.award_id('team'),'https://fcm.googleapis.com/notification-owner');
select pg_temp.assert_award(not (public.notification_state(pg_temp.award_id('team'),'https://fcm.googleapis.com/notification-owner')->>'deviceEnabled')::boolean, 'Opt-out failed');
select pg_temp.award_login('outsider');
select pg_temp.award_rejected($q$select public.notification_state(pg_temp.award_id('team'),null)$q$,'Approved active');
reset role;
set local role anon;
select pg_temp.award_rejected($q$select public.notification_state(pg_temp.award_id('team'),null)$q$,'permission denied');
reset role;
select 'Push opt-in, Admin authorization, audiences, deduplication, scheduling, and profile isolation passed' as result;
