-- 일정에 만남 시작·종료 시각을 둔다(둘 다 비워 둘 수 있다 = 시각 미정).
--  - 시각은 정시 단위(시)로만 받는다. 혼잡도 누적(congestion_hourly)이 1시간 단위이기 때문이다.
--  - start_hour: 0~23, end_hour: 1~24(24 = 자정). 둘 다 있으면 end_hour > start_hour.
--  - 날짜가 오늘(한국 시간)이면 지금 이후 시각만 받는다: start_hour, end_hour 모두 현재 '시'보다 커야 한다.
--    예) 13시 10분에 만들면 14시부터 고를 수 있다.
-- 추천 엔진은 시각에 따라 혼잡도 구간을 정한다(둘 다 → 그 구간, 시작만 → 시작 후 3시간, 끝만 → 끝 전 3시간, 미정 → 10~20시).

alter table public.outing_requests
  add column start_hour smallint check (start_hour between 0 and 23),
  add column end_hour   smallint check (end_hour between 1 and 24),
  add constraint outing_requests_hours_order check (start_hour is null or end_hour is null or end_hour > start_hour);

-- 요청 생성: 시각 두 개를 더 받는 함수로 바꾼다.
drop function public.create_outing_request(uuid, date, integer, text[], text[], uuid[]);

create function public.create_outing_request(
  p_group_id    uuid,
  p_target_date date,
  p_budget_band integer,
  p_purposes    text[],
  p_meals       text[],
  p_member_ids  uuid[],
  p_start_hour  integer default null,
  p_end_hour    integer default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid      uuid := (select auth.uid());
  v_now      timestamp := now() at time zone 'Asia/Seoul';
  v_today    date := v_now::date;
  v_members  uuid[];
  v_meals    text[];
  v_purposes text[];
  v_id       uuid;
begin
  if v_uid is null then
    raise exception '로그인이 필요합니다.' using errcode = '28000';
  end if;

  if not exists (
    select 1 from public.group_members where group_id = p_group_id and user_id = v_uid
  ) then
    raise exception '이 그룹의 멤버가 아닙니다.' using errcode = 'P0002';
  end if;

  if p_target_date is null or p_target_date < v_today or p_target_date > v_today + 10 then
    raise exception '날짜는 오늘부터 10일 안에서 골라 주세요.' using errcode = 'P0001';
  end if;
  if p_budget_band is null or p_budget_band not between 1 and 5 then
    raise exception '예산을 골라 주세요.' using errcode = 'P0001';
  end if;

  -- 시각: 둘 다 비워도 되고 하나만 넣어도 된다.
  if (p_start_hour is not null and p_start_hour not between 0 and 23)
     or (p_end_hour is not null and p_end_hour not between 1 and 24) then
    raise exception '시각이 올바르지 않습니다.' using errcode = 'P0001';
  end if;
  if p_start_hour is not null and p_end_hour is not null and p_end_hour <= p_start_hour then
    raise exception '종료 시각은 시작 시각보다 늦어야 합니다.' using errcode = 'P0001';
  end if;
  if p_target_date = v_today
     and (coalesce(p_start_hour, 24) <= extract(hour from v_now) or coalesce(p_end_hour, 24) <= extract(hour from v_now)) then
    raise exception '오늘 일정은 지금 이후 시각만 고를 수 있습니다.' using errcode = 'P0001';
  end if;

  -- 목적은 비워 둘 수 있다('골고루'). 중복은 합치고, 알 수 없는 값이나 4개 이상은 받지 않는다.
  select coalesce(array(select distinct m from unnest(coalesce(p_purposes, '{}')) as m), '{}') into v_purposes;
  if cardinality(v_purposes) > 3
     or not (v_purposes <@ array['meal', 'cafe', 'walk', 'culture', 'show', 'activity', 'shopping']::text[]) then
    raise exception '일정 목적은 올바른 값으로 3개까지 고를 수 있습니다.' using errcode = 'P0001';
  end if;

  select coalesce(array(select distinct m from unnest(coalesce(p_meals, '{}')) as m), '{}') into v_meals;
  if cardinality(v_meals) = 0 or not (v_meals <@ array['lunch', 'dinner', 'cafe', 'drink']::text[]) then
    raise exception '식사 종류가 올바르지 않습니다.' using errcode = 'P0001';
  end if;

  -- 만든 사람을 넣고 중복을 없앤다.
  select array(select distinct m from unnest(coalesce(p_member_ids, '{}') || v_uid) as m) into v_members;

  if exists (
    select 1 from unnest(v_members) as m
    where not exists (select 1 from public.group_members g where g.group_id = p_group_id and g.user_id = m)
  ) then
    raise exception '그룹 멤버가 아닌 사람이 포함돼 있습니다.' using errcode = 'P0001';
  end if;

  insert into public.outing_requests (group_id, created_by, target_date, start_hour, end_hour, budget_band, purposes, meals)
  values (p_group_id, v_uid, p_target_date, p_start_hour, p_end_hour, p_budget_band, v_purposes, v_meals)
  returning id into v_id;

  insert into public.request_participants (request_id, user_id)
  select v_id, m from unnest(v_members) as m;

  return v_id;
end;
$$;

revoke execute on function public.create_outing_request(uuid, date, integer, text[], text[], uuid[], integer, integer) from public, anon;
grant  execute on function public.create_outing_request(uuid, date, integer, text[], text[], uuid[], integer, integer) to authenticated;
