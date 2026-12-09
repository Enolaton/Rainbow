-- citydata 수집 스케줄. 마이그레이션이 아니라 Supabase SQL Editor 에서 한 번 직접 실행한다.
-- (프로젝트 주소와 비밀값이 들어가므로 마이그레이션으로 관리하지 않는다.)
--
-- 사전 준비
--   1. Dashboard > Database > Extensions 에서 pg_cron, pg_net 활성화 (Vault 는 기본 제공)
--   2. Edge Function 배포:  supabase functions deploy collect-citydata --no-verify-jwt
--   3. Edge Function 시크릿: supabase secrets set SEOUL_API_KEY=... COLLECTOR_SECRET=...
--   4. 아래 <...> 자리를 채워 실행. 값은 이 파일에 저장(커밋)하지 말 것.

-- 1) 비밀값을 Vault 에 보관 (같은 이름이 이미 있으면 먼저 vault.update_secret 사용)
select vault.create_secret('https://<project-ref>.supabase.co', 'project_url');
select vault.create_secret('<COLLECTOR_SECRET 과 같은 값>', 'collector_secret');

-- 2) 30분마다 수집. 호출은 비동기(pg_net)라 이 쿼리는 바로 끝난다. 결과는 net._http_response 에서 본다.
select cron.schedule(
  'collect-citydata',
  '*/30 * * * *',
  $$
  select net.http_post(
    url     := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url')
               || '/functions/v1/collect-citydata',
    headers := jsonb_build_object(
      'content-type', 'application/json',
      'x-collector-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'collector_secret')
    ),
    body    := '{}'::jsonb,
    timeout_milliseconds := 120000
  );
  $$
);

-- 3) 매일 새벽 4시(KST = 19:00 UTC)에 3일이 지난 스냅샷 삭제
select cron.schedule(
  'purge-snapshots',
  '0 19 * * *',
  $$ select private.purge_old_snapshots(3); $$
);

-- 4) 매일 새벽 4시 5분(KST = 19:05 UTC)에 366일(1년 + 1일)이 지난 혼잡도 요약 삭제
select cron.schedule(
  'purge-congestion',
  '5 19 * * *',
  $$ select private.purge_old_congestion(366); $$
);

-- 확인 / 중지
--   select jobid, jobname, schedule, active from cron.job;
--   select * from cron.job_run_details order by start_time desc limit 10;
--   select cron.unschedule('collect-citydata');
