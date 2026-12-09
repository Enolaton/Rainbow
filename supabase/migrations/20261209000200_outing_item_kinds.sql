-- 일정 항목 구조 1단계: 항목 종류 확장과 호환 이전 (docs/ITEMS_DESIGN.md §2·§3).
--  - kind 를 place/restaurant/cafe/park/shopping/culture/drink/activity 8가지로 늘린다.
--    기존 값 이전: main → place, lunch·dinner → restaurant (점심/저녁 구분은 없앤다), cafe·drink 는 그대로.
--  - status(collecting·reacting·confirmed)를 추가한다. 기존 행은 모두 confirmed.
--    카드 반응 중인 항목은 장소가 정해지기 전이라 name·lat·lng 가 비어 있을 수 있다(confirmed 일 때만 필수).
--  - confirm_outing 은 새 종류로 바꾼다(첫 항목은 place, 나머지는 place 가 아닌 종류).
-- 카드·반응 표와 "일정 추가하기"는 다음 단계. outing_requests.meals 는 이 단계에서 건드리지 않는다(다음 단계에서 정리).
-- 앱과 함께 배포해야 한다(앱이 보내는 kind 값이 바뀐다).

alter table public.outing_items drop constraint if exists outing_items_kind_check;

update public.outing_items set kind = 'place'      where kind = 'main';
update public.outing_items set kind = 'restaurant' where kind in ('lunch', 'dinner');

alter table public.outing_items
  add constraint outing_items_kind_check
  check (kind in ('place', 'restaurant', 'cafe', 'park', 'shopping', 'culture', 'drink', 'activity'));

alter table public.outing_items
  add column status text not null default 'confirmed'
    check (status in ('collecting', 'reacting', 'confirmed'));

alter table public.outing_items
  alter column name drop not null,
  alter column lat  drop not null,
  alter column lng  drop not null,
  add constraint outing_items_confirmed_filled
    check (status <> 'confirmed' or (name is not null and lat is not null and lng is not null));

-- 일정 확정(수정 포함). 기존과 같은 동작이고 항목 종류 값만 새 것으로 바꿨다.
-- p_items: [{kind, place_id?, name, address?, lat, lng, url?}] 순서대로 1..n 번이 된다. 첫 항목은 place 여야 한다.
create or replace function public.confirm_outing(p_request_id uuid, p_items jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid  uuid := (select auth.uid());
  v_req  public.outing_requests%rowtype;
  v_item jsonb;
  v_n    integer;
  v_i    integer := 0;
begin
  if v_uid is null then
    raise exception '로그인이 필요합니다.' using errcode = '28000';
  end if;

  select * into v_req from public.outing_requests where id = p_request_id;
  if not found or v_req.created_by <> v_uid then
    raise exception '일정을 확정할 수 있는 사람이 아닙니다.' using errcode = 'P0002';
  end if;
  if v_req.status not in ('recommended', 'confirmed') then
    raise exception '추천이 나온 뒤에 확정할 수 있어요.' using errcode = 'P0001';
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception '일정을 골라 주세요.' using errcode = 'P0001';
  end if;
  v_n := jsonb_array_length(p_items);
  if v_n < 1 or v_n > 12 then
    raise exception '일정은 1~12곳으로 골라 주세요.' using errcode = 'P0001';
  end if;
  if p_items -> 0 ->> 'kind' <> 'place' then
    raise exception '첫 일정은 추천 장소여야 해요.' using errcode = 'P0001';
  end if;

  delete from public.outing_items where request_id = p_request_id;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_i := v_i + 1;
    if v_item ->> 'kind' = 'place' and v_i > 1 then
      raise exception '추천 장소는 첫 일정으로만 넣을 수 있어요.' using errcode = 'P0001';
    end if;
    insert into public.outing_items (request_id, position, kind, place_id, name, address, lat, lng, url, status)
    values (
      p_request_id,
      v_i,
      v_item ->> 'kind',
      nullif(v_item ->> 'place_id', '')::integer,
      btrim(v_item ->> 'name'),
      nullif(btrim(coalesce(v_item ->> 'address', '')), ''),
      round((v_item ->> 'lat')::numeric, 3),
      round((v_item ->> 'lng')::numeric, 3),
      nullif(v_item ->> 'url', ''),
      'confirmed'
    );
  end loop;

  update public.outing_requests set status = 'confirmed' where id = p_request_id;
end;
$$;
