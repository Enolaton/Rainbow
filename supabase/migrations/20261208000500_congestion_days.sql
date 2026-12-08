-- 추천 엔진이 쓰는 혼잡도 요약: 장소별로 '하루에 한 값'(선택한 시각 구간의 평균 단계)을 돌려준다.
--  - congestion_hourly 칸 하나의 값 = :00 구간과 :30 구간 중 관측된 값의 평균(0~3).
--  - 하루의 값 = 시각 구간(p_hours)에 든 칸들의 평균. 구간의 절반 이상이 관측된 날만 센다(수집이 중간에 시작한 날·오늘 같은 일부 관측 방지).
--  - same_dow: 선택한 요일(p_dow, 0=일 … 6=토)의 날들만. prior: 요일과 무관하게 모든 날의 평균(관측이 적을 때 끌어당기는 기준).
--  - 장소 수(121)만큼 행이 나와 PostgREST 의 행 수 제한(1000)에 걸리지 않는다.
-- 서버(service role)만 부른다. 추정 계산은 src/lib/congestion-profile.ts.

create function public.congestion_days(p_hours integer[], p_dow integer)
returns table (place_id integer, same_dow jsonb, prior numeric, total_days integer)
language sql
stable
set search_path = ''
as $$
  with cell as (
    select c.place_id, c.day, c.hour,
           (coalesce(c.idx_a, c.idx_b) + coalesce(c.idx_b, c.idx_a)) / 2.0 as v
    from public.congestion_hourly c
    where c.hour = any (p_hours)
      and (c.idx_a is not null or c.idx_b is not null)
  ),
  per_day as (
    select place_id, day, avg(v) as v
    from cell
    group by place_id, day
    having count(*) * 2 >= cardinality(p_hours)
  )
  select d.place_id,
         coalesce(jsonb_agg(jsonb_build_object('d', d.day::text, 'v', round(d.v, 4)) order by d.day)
                  filter (where extract(dow from d.day) = p_dow), '[]'::jsonb) as same_dow,
         round(avg(d.v), 4) as prior,
         count(*)::integer as total_days
  from per_day d
  group by d.place_id;
$$;

revoke execute on function public.congestion_days(integer[], integer) from public, anon, authenticated;
grant  execute on function public.congestion_days(integer[], integer) to service_role;
