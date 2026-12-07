-- KOPIS 공연 수집 스케줄. 마이그레이션이 아니라 직접 한 번 실행한다(events.sql 과 같은 방식).
-- 사전 준비: Edge Function 배포  supabase functions deploy collect-kopis --no-verify-jwt
--            시크릿 KOPIS_API_KEY, COLLECTOR_SECRET. project_url, collector_secret 은 Vault 에 있다.
--
-- 매일 새벽 3시 50분 KST(= 18:50 UTC). collect-events(3:30)와 시간을 겹치지 않게 한다.
-- 처음에는 새 공연 250건씩만 상세를 채우므로 수동으로 5번 정도 호출해 두고 걸면 된다.
select cron.schedule(
  'collect-kopis',
  '50 18 * * *',
  $$
  select net.http_post(
    url     := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url')
               || '/functions/v1/collect-kopis',
    headers := jsonb_build_object(
      'content-type', 'application/json',
      'x-collector-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'collector_secret')
    ),
    body    := '{}'::jsonb,
    timeout_milliseconds := 150000
  );
  $$
);

-- 확인 / 중지
--   select jobid, jobname, schedule, active from cron.job;
--   select cron.unschedule('collect-kopis');
