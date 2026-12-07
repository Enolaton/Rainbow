-- DB 정리 (Supabase advisors 점검 결과와 결정 사항 반영)
--
-- 1) snapshots 중복 인덱스 제거
--    snapshots_collected_idx 는 snapshots_collected_at_idx(보존 정책 마이그레이션)와 똑같은 인덱스다.
--    snapshots_place_collected_idx 는 unique (place_id, collected_at) 인덱스가 이미 같은 열을 덮는다(역방향 스캔 가능).
--    하루 약 5,800행이 쌓이는 표라 인덱스가 하나 줄 때마다 쓰기와 용량이 아낀다.
drop index if exists public.snapshots_collected_idx;
drop index if exists public.snapshots_place_collected_idx;

-- 2) 사용자 제보(user_report)는 수집·저장하지 않기로 했다(MVP 이후 항목). 쓰지 않는 출처 값을 제약에서 뺀다.
alter table public.events drop constraint if exists events_source_check;
alter table public.events add constraint events_source_check
  check (source in ('seoul_culture', 'kopis', 'tourapi', 'manual'));

-- 3) rls_auto_enable() 은 새 테이블에 RLS 를 자동으로 켜는 이벤트 트리거용 함수로, 대시보드에서 만들어졌다.
--    SECURITY DEFINER 인데 anon·authenticated 가 REST(/rest/v1/rpc)로 호출할 수 있어 막는다. 이벤트 트리거 실행에는 영향이 없다.
do $$
begin
  if to_regprocedure('public.rls_auto_enable()') is not null then
    revoke all on function public.rls_auto_enable() from public, anon, authenticated;
  end if;
end
$$;
