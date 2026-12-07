-- 서울시 문화행사 수집 스케줄. 마이그레이션이 아니라 Supabase SQL Editor 에서 한 번 직접 실행한다.
-- citydata 스케줄(collector.sql)을 이미 걸었다면 project_url, collector_secret 은 Vault 에 있으므로 1) 은 건너뛴다.
--
-- 사전 준비
--   1. Edge Function 배포:  supabase functions deploy collect-events --no-verify-jwt
--      (시크릿 SEOUL_API_KEY, COLLECTOR_SECRET 은 collect-citydata 와 같은 값을 쓴다)
--   2. 수동 시험:  curl -X POST -H "x-collector-secret: <값>" https://<project-ref>.supabase.co/functions/v1/collect-events
--      응답: { apiTotal, fetched, ended, invalid, saved, linked, failedPages }

-- 1) 하루 한 번(새벽 3시 30분 KST = 18:30 UTC) 수집. 호출은 비동기(pg_net)라 이 쿼리는 바로 끝난다.
select cron.schedule(
  'collect-events',
  '30 18 * * *',
  $$
  select net.http_post(
    url     := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url')
               || '/functions/v1/collect-events',
    headers := jsonb_build_object(
      'content-type', 'application/json',
      'x-collector-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'collector_secret')
    ),
    body    := '{}'::jsonb,
    timeout_milliseconds := 120000
  );
  $$
);

-- 2) 매일 새벽 4시 10분(KST = 19:10 UTC)에 끝난 지 30일이 지난 서울시 행사 삭제
select cron.schedule(
  'purge-events',
  '10 19 * * *',
  $$ delete from public.events where source = 'seoul_culture' and end_date < current_date - 30; $$
);

-- 확인 / 중지
--   select jobid, jobname, schedule, active from cron.job;
--   select * from cron.job_run_details order by start_time desc limit 10;
--   select cron.unschedule('collect-events');
