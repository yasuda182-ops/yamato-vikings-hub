create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

create function app_private.invoke_push_worker()
returns bigint language plpgsql security definer set search_path = '' as $$
declare config jsonb; request_id bigint;
begin
  select decrypted_secret::jsonb into config from vault.decrypted_secrets where name = 'yamato_push_config';
  if config is null or length(config->>'workerSecret') < 32 then return null; end if;
  select net.http_post(
    url := (config->>'url') || '/functions/v1/push-dispatch',
    headers := jsonb_build_object('Content-Type','application/json','x-worker-secret',config->>'workerSecret'),
    body := '{}'::jsonb, timeout_milliseconds := 5000
  ) into request_id;
  return request_id;
end;
$$;
revoke all on function app_private.invoke_push_worker() from public, anon, authenticated, service_role;
select cron.schedule('yamato-push-minute','* * * * *','select app_private.invoke_push_worker();');
