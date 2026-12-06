-- 나들이 요청 재구성.
--  - 요청(만든 사람이 정함): 날짜, 1인 예산, 모임 목적, 끼니 구성, 참여 멤버. 비회원 동행 인원은 없앤다.
--  - 내 조건(참여자 각자): 출발 지역, 오늘의 기분, 이동 허용도. 가능 시간과 개인 예산은 없앤다.
-- 출발 지역은 서울 밖도 허용하는 자유 지역이다. 앱이 카카오 주소·장소 검색으로 고른 지역의 이름과 좌표(소수점 3자리)를 보낸다.

-- 요청: 예산·목적·끼니 추가, 동행 인원 삭제
alter table public.outing_requests
  add column budget_band smallint not null default 2 check (budget_band between 1 and 4),
  add column purpose     text     not null default 'both' check (purpose in ('food', 'play', 'both')),
  add column meals       text[]   not null default '{lunch,dinner}'
    check (cardinality(meals) >= 1 and meals <@ array['lunch', 'dinner', 'cafe', 'drink']::text[]);

alter table public.outing_requests
  alter column budget_band drop default,
  alter column purpose     drop default,
  alter column meals       drop default;

alter table public.outing_requests drop column guest_count;

-- 내 조건: 출발 지역 이름 추가, 시간·개인 예산·121곳 출발지 삭제
alter table public.request_inputs
  add column start_label text check (start_label is null or char_length(start_label) between 1 and 60);

alter table public.request_inputs
  drop column available_from,
  drop column available_to,
  drop column budget_band,
  drop column start_place_id;

-- 요청 생성: 이전 함수를 없애고 새 인자로 다시 만든다.
drop function public.create_outing_request(uuid, date, integer, uuid[]);

create function public.create_outing_request(
  p_group_id    uuid,
  p_target_date date,
  p_budget_band integer,
  p_purpose     text,
  p_meals       text[],
  p_member_ids  uuid[]
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid     uuid := (select auth.uid());
  v_today   date := (now() at time zone 'Asia/Seoul')::date;
  v_members uuid[];
  v_meals   text[];
  v_id      uuid;
begin
  if v_uid is null then
    raise exception '로그인이 필요합니다.' using errcode = '28000';
  end if;

  if not exists (
    select 1 from public.group_members where group_id = p_group_id and user_id = v_uid
  ) then
    raise exception '이 그룹의 멤버가 아닙니다.' using errcode = 'P0002';
  end if;

  if p_target_date is null or p_target_date < v_today or p_target_date > v_today + 90 then
    raise exception '날짜는 오늘부터 90일 안에서 골라 주세요.' using errcode = 'P0001';
  end if;
  if p_budget_band is null or p_budget_band not between 1 and 4 then
    raise exception '예산을 골라 주세요.' using errcode = 'P0001';
  end if;
  if p_purpose is null or p_purpose not in ('food', 'play', 'both') then
    raise exception '모임 목적을 골라 주세요.' using errcode = 'P0001';
  end if;

  select coalesce(array(select distinct m from unnest(coalesce(p_meals, '{}')) as m), '{}') into v_meals;
  if cardinality(v_meals) = 0 or not (v_meals <@ array['lunch', 'dinner', 'cafe', 'drink']::text[]) then
    raise exception '끼니 구성을 하나 이상 골라 주세요.' using errcode = 'P0001';
  end if;

  -- 만든 사람을 넣고 중복을 없앤다.
  select array(select distinct m from unnest(coalesce(p_member_ids, '{}') || v_uid) as m) into v_members;

  if exists (
    select 1 from unnest(v_members) as m
    where not exists (select 1 from public.group_members g where g.group_id = p_group_id and g.user_id = m)
  ) then
    raise exception '그룹 멤버가 아닌 사람이 포함돼 있습니다.' using errcode = 'P0001';
  end if;

  insert into public.outing_requests (group_id, created_by, target_date, budget_band, purpose, meals)
  values (p_group_id, v_uid, p_target_date, p_budget_band, p_purpose, v_meals)
  returning id into v_id;

  insert into public.request_participants (request_id, user_id)
  select v_id, m from unnest(v_members) as m;

  return v_id;
end;
$$;

-- 내 조건 저장(처음 입력과 수정 모두). 참여자만 저장할 수 있고, 저장하면 입력 완료로 표시된다.
drop function public.submit_request_input(uuid, integer, time, time, text, integer, text);

create function public.submit_request_input(
  p_request_id       uuid,
  p_start_label      text,
  p_start_lat        numeric,
  p_start_lng        numeric,
  p_mood             text,
  p_travel_tolerance text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid   uuid := (select auth.uid());
  v_label text := btrim(coalesce(p_start_label, ''));
begin
  if v_uid is null then
    raise exception '로그인이 필요합니다.' using errcode = '28000';
  end if;

  if not exists (
    select 1
    from public.request_participants rp
    join public.outing_requests r on r.id = rp.request_id
    where rp.request_id = p_request_id and rp.user_id = v_uid and r.status = 'collecting'
  ) then
    raise exception '입력할 수 있는 요청이 아닙니다.' using errcode = 'P0002';
  end if;

  if char_length(v_label) not between 1 and 60 then
    raise exception '출발 지역을 골라 주세요.' using errcode = 'P0001';
  end if;
  -- 한반도 범위 밖 좌표는 받지 않는다.
  if p_start_lat is null or p_start_lng is null
     or p_start_lat not between 33 and 39 or p_start_lng not between 124 and 132 then
    raise exception '출발 지역의 위치가 올바르지 않습니다.' using errcode = 'P0001';
  end if;
  if p_mood is null or p_mood not in ('calm', 'lively', 'new', 'food') then
    raise exception '기분을 골라 주세요.' using errcode = 'P0001';
  end if;
  if p_travel_tolerance is null or p_travel_tolerance not in ('little', 'normal', 'any') then
    raise exception '이동 허용도를 골라 주세요.' using errcode = 'P0001';
  end if;

  insert into public.request_inputs
    (request_id, user_id, start_label, start_lat, start_lng, mood, travel_tolerance)
  values
    (p_request_id, v_uid, v_label, round(p_start_lat, 3), round(p_start_lng, 3), p_mood, p_travel_tolerance)
  on conflict (request_id, user_id) do update
    set start_label      = excluded.start_label,
        start_lat        = excluded.start_lat,
        start_lng        = excluded.start_lng,
        mood             = excluded.mood,
        travel_tolerance = excluded.travel_tolerance;

  update public.request_participants
  set submitted_at = now()
  where request_id = p_request_id and user_id = v_uid;
end;
$$;

revoke execute on function public.create_outing_request(uuid, date, integer, text, text[], uuid[])      from public, anon;
revoke execute on function public.submit_request_input(uuid, text, numeric, numeric, text, text)         from public, anon;
grant  execute on function public.create_outing_request(uuid, date, integer, text, text[], uuid[])      to authenticated;
grant  execute on function public.submit_request_input(uuid, text, numeric, numeric, text, text)         to authenticated;
