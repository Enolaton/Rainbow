-- 일정 항목 구조 2단계: 첫 장소를 확정하고 항목을 하나씩 덧붙이는 함수 (docs/ITEMS_DESIGN.md §2·§3).
--  - confirm_first_place: 추천 3곳 중 하나를 첫 항목(place)으로 확정한다. 일정이 확정 상태가 된다.
--  - add_outing_item:     확정된 일정에 항목을 하나 덧붙인다(직전 항목 뒤). 카드 추천은 3단계에서 이 자리를 대신한다.
--  - remove_outing_item:  마지막 항목을 뺀다(첫 장소는 뺄 수 없다).
-- 기존 confirm_outing·outing_requests.meals 는 건드리지 않는다(앱 배포 전후로 옛 앱이 계속 동작하도록 확장만 한다).
-- 4단계가 끝난 뒤 정리 마이그레이션에서 confirm_outing·meals 를 지운다.

create function public.confirm_first_place(p_request_id uuid, p_place_id integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid   uuid := (select auth.uid());
  v_req   public.outing_requests%rowtype;
  v_place record;
  v_rec   jsonb;
begin
  if v_uid is null then
    raise exception '로그인이 필요합니다.' using errcode = '28000';
  end if;

  select * into v_req from public.outing_requests where id = p_request_id for update;
  if not found or v_req.created_by <> v_uid then
    raise exception '일정을 확정할 수 있는 사람이 아닙니다.' using errcode = 'P0002';
  end if;
  if v_req.status not in ('recommended', 'confirmed') then
    raise exception '추천이 나온 뒤에 확정할 수 있어요.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.outing_items where request_id = p_request_id and position > 1) then
    raise exception '이미 담은 항목이 있어요. 마지막 항목부터 빼고 바꿔 주세요.' using errcode = 'P0001';
  end if;

  -- 가장 최근 추천 3곳 중 하나여야 한다.
  select result into v_rec
  from public.recommendations
  where request_id = p_request_id
  order by created_at desc
  limit 1;
  if v_rec is null or not exists (
    select 1 from jsonb_array_elements(v_rec -> 'places') e where (e ->> 'place_id')::integer = p_place_id
  ) then
    raise exception '추천된 장소 중에서 골라 주세요.' using errcode = 'P0001';
  end if;

  select area_nm, lat, lng into v_place from public.places where id = p_place_id;
  if not found or v_place.lat is null or v_place.lng is null then
    raise exception '장소를 찾을 수 없어요.' using errcode = 'P0001';
  end if;

  delete from public.outing_items where request_id = p_request_id;
  insert into public.outing_items (request_id, position, kind, place_id, name, lat, lng, status)
  values (p_request_id, 1, 'place', p_place_id, v_place.area_nm, round(v_place.lat::numeric, 3), round(v_place.lng::numeric, 3), 'confirmed');

  update public.outing_requests set status = 'confirmed' where id = p_request_id;
end;
$$;

create function public.add_outing_item(
  p_request_id uuid,
  p_kind       text,
  p_name       text,
  p_address    text,
  p_lat        numeric,
  p_lng        numeric,
  p_url        text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid  uuid := (select auth.uid());
  v_req  public.outing_requests%rowtype;
  v_n    integer;
  v_name text := btrim(coalesce(p_name, ''));
begin
  if v_uid is null then
    raise exception '로그인이 필요합니다.' using errcode = '28000';
  end if;

  select * into v_req from public.outing_requests where id = p_request_id for update;
  if not found or v_req.created_by <> v_uid then
    raise exception '일정에 항목을 담을 수 있는 사람이 아닙니다.' using errcode = 'P0002';
  end if;
  if v_req.status <> 'confirmed' then
    raise exception '첫 장소를 확정한 뒤에 항목을 담을 수 있어요.' using errcode = 'P0001';
  end if;
  if p_kind is null or p_kind not in ('restaurant', 'cafe', 'park', 'shopping', 'culture', 'drink', 'activity') then
    raise exception '고를 수 없는 종류예요.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.outing_items where request_id = p_request_id and status <> 'confirmed') then
    raise exception '앞의 항목을 먼저 정해 주세요.' using errcode = 'P0001';
  end if;
  if char_length(v_name) < 1 or char_length(v_name) > 60
     or p_lat is null or p_lng is null or p_lat not between 33 and 39 or p_lng not between 124 and 132 then
    raise exception '장소 정보가 올바르지 않아요.' using errcode = 'P0001';
  end if;
  if p_url is not null and p_url !~ '^https://place\.map\.kakao\.com/' then
    raise exception '장소 정보가 올바르지 않아요.' using errcode = 'P0001';
  end if;

  select count(*) into v_n from public.outing_items where request_id = p_request_id;
  if v_n < 1 then
    raise exception '첫 장소를 확정한 뒤에 항목을 담을 수 있어요.' using errcode = 'P0001';
  end if;
  if v_n >= 12 then
    raise exception '일정은 12곳까지 담을 수 있어요.' using errcode = 'P0001';
  end if;

  insert into public.outing_items (request_id, position, kind, name, address, lat, lng, url, status)
  values (
    p_request_id,
    v_n + 1,
    p_kind,
    v_name,
    nullif(left(btrim(coalesce(p_address, '')), 100), ''),
    round(p_lat, 3),
    round(p_lng, 3),
    nullif(p_url, ''),
    'confirmed'
  );
end;
$$;

create function public.remove_outing_item(p_request_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_req public.outing_requests%rowtype;
  v_last integer;
begin
  if v_uid is null then
    raise exception '로그인이 필요합니다.' using errcode = '28000';
  end if;

  select * into v_req from public.outing_requests where id = p_request_id for update;
  if not found or v_req.created_by <> v_uid then
    raise exception '일정에서 항목을 뺄 수 있는 사람이 아닙니다.' using errcode = 'P0002';
  end if;

  select max(position) into v_last from public.outing_items where request_id = p_request_id;
  if v_last is null or v_last <= 1 then
    raise exception '뺄 항목이 없어요. 첫 장소는 다른 장소로 바꿔 주세요.' using errcode = 'P0001';
  end if;

  delete from public.outing_items where request_id = p_request_id and position = v_last;
end;
$$;

revoke execute on function public.confirm_first_place(uuid, integer)                                      from public, anon;
revoke execute on function public.add_outing_item(uuid, text, text, text, numeric, numeric, text)         from public, anon;
revoke execute on function public.remove_outing_item(uuid)                                                from public, anon;
grant  execute on function public.confirm_first_place(uuid, integer)                                      to authenticated;
grant  execute on function public.add_outing_item(uuid, text, text, text, numeric, numeric, text)         to authenticated;
grant  execute on function public.remove_outing_item(uuid)                                                to authenticated;
