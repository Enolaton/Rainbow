-- TourAPI(한국관광공사) 서울 행사 수집 스케줄. 직접 한 번 실행한다(events.sql 과 같은 방식).
-- 사전 준비: supabase functions deploy collect-tourapi --no-verify-jwt, 시크릿 TOURAPI_KEY, COLLECTOR_SECRET.
-- 매일 새벽 4시 KST(= 19:00 UTC). 호출 한 번에 끝난다(서울 행사 약 200건, 진행 중인 건 수십 건).
select cron.schedule(
  'collect-tourapi',
  '0 19 * * *',
  $$
  select net.http_post(
    url     := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url')
               || '/functions/v1/collect-tourapi',
    headers := jsonb_build_object(
      'content-type', 'application/json',
      'x-collector-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'collector_secret')
    ),
    body    := '{}'::jsonb,
    timeout_milliseconds := 60000
  );
  $$
);

-- 확인 / 중지
--   select jobid, jobname, schedule, active from cron.job;
--   select cron.unschedule('collect-tourapi');
