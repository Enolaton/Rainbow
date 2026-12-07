-- 운영 점검용 스케줄. 직접 한 번 실행한다(events.sql 과 같은 방식).
-- pg_cron 은 실행 기록(cron.job_run_details)을 지우지 않는다. 30분 주기 작업이 하루 48줄씩 쌓이므로 7일이 지난 기록을 매일 지운다.
-- 매일 새벽 4시 30분 KST(= 19:30 UTC), 다른 작업이 모두 끝난 뒤.
select cron.schedule(
  'purge-cron-history',
  '30 19 * * *',
  $$ delete from cron.job_run_details where end_time < now() - interval '7 days'; $$
);

-- 확인 / 중지
--   select jobid, jobname, schedule, active from cron.job;
--   select cron.unschedule('purge-cron-history');
