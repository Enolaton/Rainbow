-- events 보존 정책.
-- 행사는 기간이 하루짜리부터 상설 전시까지 제각각이라 기간 기준으로 나눠 지운다.
--
--   단기   기간 7일 이하(팝업, 단일 공연)            종료 1일 뒤 삭제
--   장기   기간 8일 이상(전시, 장기 공연, 체험)       종료 7일 뒤 삭제
--   상설   기간 730일 초과이거나 종료일이 2년 이상 뒤  종료일을 믿지 않는다 → 아래 '미관측' 규칙만 적용
--
-- 외부 수집(seoul_culture, kopis, tourapi) 행사에는 '미관측' 규칙도 적용한다.
-- 수집할 때마다 last_seen_at 을 갱신하므로, 14일 동안 한 번도 수집되지 않았다면
-- 원본에서 취소·삭제된 행사로 보고 종료일 전이라도 지운다. 수동 등록(manual)에는 적용하지 않는다.
-- 스케줄은 supabase/cron/events.sql 에서 건다.

alter table public.events add column if not exists last_seen_at timestamptz not null default now();

create or replace function private.purge_events()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  deleted integer;
begin
  delete from public.events e
   where
     -- 원본에서 사라진 외부 수집 행사(상설 포함)
     (e.source in ('seoul_culture', 'kopis', 'tourapi') and e.last_seen_at < now() - interval '14 days')
     -- 단기: 종료 1일 뒤
     or ((e.end_date - e.start_date) < 7 and e.end_date <= current_date - 1)
     -- 장기: 종료 7일 뒤(상설 제외)
     or ((e.end_date - e.start_date) >= 7
         and (e.end_date - e.start_date) < 730
         and e.end_date <= current_date + 730
         and e.end_date <= current_date - 7);
  get diagnostics deleted = row_count;
  return deleted;
end;
$$;

-- 외부 역할이 호출하지 못하게 한다. pg_cron 은 postgres 권한으로 실행한다.
revoke all on function private.purge_events() from public, anon, authenticated;
