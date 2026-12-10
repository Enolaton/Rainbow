-- 산 3곳(아차산·응봉산·청계산)을 추천·수집 대상에서 뺀다.
-- 이유: 산 근처에는 식당·카페 후보가 거의 없어(반경 1km 식당 0곳인 곳도 있다) 다음 항목을 이어갈 수 없고,
--       121곳 중 산은 드물다(2026-12-09 사용자 결정). 수집기는 places 표를 기준으로 도니 행을 지우면 더는 수집하지 않는다.
-- 연쇄: place_snapshots·congestion_hourly 의 해당 행은 on delete cascade 로 함께 지워지고,
--       events.area_cd·outing_items.place_id·outing_requests 의 장소 참조는 on delete set null 이다.
-- 운영 DB 에 적용하기 전에 지울 행과 연쇄 건수를 확인한다(적용 전 백업은 별도).

delete from public.places
 where area_cd in ('POI102', 'POI107', 'POI112')
   and area_nm in ('아차산', '응봉산', '청계산');

do $$
declare
  v_total integer;
  v_left  integer;
begin
  select count(*) into v_total from public.places;
  select count(*) into v_left from public.places where area_cd in ('POI102', 'POI107', 'POI112');
  if v_left <> 0 then
    raise exception '산 3곳이 남아 있습니다: %', v_left;
  end if;
  if v_total <> 118 then
    raise exception 'places 가 118행이 아닙니다: %', v_total;
  end if;
end $$;
