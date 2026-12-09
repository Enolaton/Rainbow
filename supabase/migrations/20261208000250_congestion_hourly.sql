-- 혼잡도 요약: 장소 × 한국 날짜 × 시간별 서울시 혼잡 단계를 1년(366일) 동안 쌓는다.
-- 원본 snapshots 는 3일만 보관(용량)하므로, 요일·시간대 패턴은 이 표에서 계산한다. 설계: docs/CONGESTION_MODEL.md
--
-- 저장 방식: snapshots 에 행이 들어올 때 트리거가 같은 트랜잭션에서 칸(장소, 날짜, 시간)의 :00/:30 열을 덮어쓴다.
--   - 같은 회차가 다시 들어와도(재시도) 같은 값으로 덮어써서 중복 집계가 없다.
--   - 요약 쓰기가 실패해도 원본 수집은 막지 않는다(경고만 남긴다).
--   - 칸은 수집 시각이 아니라 서울시 관측 시각(ppltn_at)으로 정한다. ppltn_at 은 수집 시각보다 보통 30분 앞선다.
-- 서울시 4단계를 그대로 번호로 쓴다: 여유 0, 보통 1, 약간 붐빔 2, 붐빔 3.

create table public.congestion_hourly (
  place_id integer  not null references public.places(id) on delete cascade,
  day      date     not null,                                    -- 한국 시간 날짜
  hour     smallint not null check (hour between 0 and 23),      -- 한국 시간
  idx_a    smallint check (idx_a between 0 and 3),              -- :00~:29 관측
  idx_b    smallint check (idx_b between 0 and 3),              -- :30~:59 관측
  primary key (place_id, day, hour)
);

-- 보관 기간 삭제는 날짜로 자르므로 날짜 인덱스를 둔다.
create index congestion_hourly_day_idx on public.congestion_hourly (day);

alter table public.congestion_hourly enable row level security;
create policy congestion_hourly_read on public.congestion_hourly for select to anon, authenticated using (true);

-- 새로 들어온 스냅샷 행들을 칸에 덮어쓴다.
create or replace function private.record_congestion()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    insert into public.congestion_hourly as t (place_id, day, hour, idx_a, idx_b)
    select s.place_id, s.day, s.hour,
           (array_agg(s.idx order by s.collected_at desc) filter (where s.slot = 0))[1],
           (array_agg(s.idx order by s.collected_at desc) filter (where s.slot = 1))[1]
      from (
        select n.place_id, n.collected_at,
               k.at_kst::date as day,
               extract(hour from k.at_kst)::smallint as hour,
               (extract(minute from k.at_kst) >= 30)::int as slot,
               case n.congest_lvl when '여유' then 0 when '보통' then 1 when '약간 붐빔' then 2 when '붐빔' then 3 end as idx
          from new_rows n
         cross join lateral (select coalesce(n.ppltn_at, n.collected_at) at time zone 'Asia/Seoul' as at_kst) k
         where n.congest_lvl in ('여유', '보통', '약간 붐빔', '붐빔')
      ) s
     group by s.place_id, s.day, s.hour
    on conflict (place_id, day, hour) do update
      set idx_a = coalesce(excluded.idx_a, t.idx_a),
          idx_b = coalesce(excluded.idx_b, t.idx_b);
  exception when others then
    raise warning 'record_congestion 실패: %', sqlerrm;
  end;
  return null;
end;
$$;

revoke all on function private.record_congestion() from public, anon, authenticated;

create trigger snapshots_record_congestion
  after insert on public.snapshots
  referencing new table as new_rows
  for each statement execute function private.record_congestion();

-- 지금 남아 있는 스냅샷(약 3일치)으로 초기값을 채운다.
insert into public.congestion_hourly as t (place_id, day, hour, idx_a, idx_b)
select s.place_id, s.day, s.hour,
       (array_agg(s.idx order by s.collected_at desc) filter (where s.slot = 0))[1],
       (array_agg(s.idx order by s.collected_at desc) filter (where s.slot = 1))[1]
  from (
    select n.place_id, n.collected_at,
           k.at_kst::date as day,
           extract(hour from k.at_kst)::smallint as hour,
           (extract(minute from k.at_kst) >= 30)::int as slot,
           case n.congest_lvl when '여유' then 0 when '보통' then 1 when '약간 붐빔' then 2 when '붐빔' then 3 end as idx
      from public.snapshots n
     cross join lateral (select coalesce(n.ppltn_at, n.collected_at) at time zone 'Asia/Seoul' as at_kst) k
     where n.congest_lvl in ('여유', '보통', '약간 붐빔', '붐빔')
  ) s
 group by s.place_id, s.day, s.hour
on conflict (place_id, day, hour) do nothing;

-- 보관(기본 366일 = 1년 + 1일): 한국 시간 날짜가 기준이다. 스케줄은 supabase/cron/collector.sql.
create or replace function private.purge_old_congestion(keep_days integer default 366)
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
  delete from public.congestion_hourly
   where day < ((now() at time zone 'Asia/Seoul')::date - keep_days);
  get diagnostics deleted = row_count;
  return deleted;
end;
$$;

revoke all on function private.purge_old_congestion(integer) from public, anon, authenticated;
