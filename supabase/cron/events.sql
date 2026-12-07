-- 서울시 문화행사 수집 스케줄. 마이그레이션이 아니라 Supabase SQL Editor 에서 한 번 직접 실행한다.
-- citydata 스케줄(collector.sql)을 이미 걸었다면 project_url, collector_secret 은 Vault 에 있으므로 1) 은 건너뛴다.
--
-- 사전 준비
--   0. 마이그레이션 20261207000000_events_retention 적용(last_seen_at 열과 purge_events 함수)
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

-- 2) 매일 새벽 4시 10분(KST = 19:10 UTC)에 보존 기간이 지난 행사 삭제
--    단기(7일 이하)는 종료 1일 뒤, 장기는 종료 7일 뒤, 상설·무기한은 14일 동안 수집되지 않을 때.
--    규칙은 마이그레이션 20261207000000_events_retention.sql 의 private.purge_events() 에 있다.
select cron.schedule(
  'purge-events',
  '10 19 * * *',
  $$ select private.purge_events(); $$
);

-- 3) 매일 새벽 4시 20분(KST = 19:20 UTC), 수집기(3:30 ~ 4:00)가 끝난 뒤 출처가 다른 같은 행사를 하나로 묶는다.
--    규칙은 마이그레이션 20261208000000_events_dedupe.sql 의 private.dedupe_events() 에 있다.
select cron.schedule(
  'dedupe-events',
  '20 19 * * *',
  $$ select private.dedupe_events(); $$
);

-- 확인 / 중지
--   select jobid, jobname, schedule, active from cron.job;
--   select * from cron.job_run_details order by start_time desc limit 10;
--   select cron.unschedule('collect-events');
