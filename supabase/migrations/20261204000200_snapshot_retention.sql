-- snapshots 보존 정책.
-- 30분 간격 × 121곳 = 하루 약 5,800행. 행당 수 KB(JSON 컬럼 포함)라 오래 쌓으면 무료 한도(500MB)를 넘는다.
-- 그래서 최근 N일만 남기는 함수를 두고, 스케줄은 supabase/cron/collector.sql 에서 건다.

create index if not exists snapshots_collected_at_idx on public.snapshots (collected_at);

create or replace function private.purge_old_snapshots(keep_days integer default 3)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  deleted integer;
begin
  if keep_days < 1 then
    raise exception 'keep_days must be >= 1';
  end if;
  delete from public.snapshots
   where collected_at < now() - make_interval(days => keep_days);
  get diagnostics deleted = row_count;
  return deleted;
end;
$$;

-- 외부 역할이 호출하지 못하게 한다. pg_cron 은 postgres 권한으로 실행한다.
revoke all on function private.purge_old_snapshots(integer) from public, anon, authenticated;
