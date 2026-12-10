-- 정리 1/2: 옛 일정 항목 함수를 지우고, 식사 종류(meals) 없이 일정을 만들 수 있게 한다.
--  - confirm_outing(코스를 한 번에 확정)과 add_outing_item(항목을 직접 담기)은 카드 반응 흐름(open_outing_item 등)이 대신했다.
--    운영 앱(main)은 4단계 반영 뒤로 이 함수들을 부르지 않는다.
--  - create_outing_request 는 meals 인자 없는 함수를 새로 만든다. 옛 함수(meals 인자 있는 것)는 아직 두어 옛 앱이 계속 동작하게 한다.
--    meals 컬럼은 NULL 을 허용하게 풀어 둔다(새 함수는 값을 넣지 않는다).
-- 정리 2/2(새 앱 배포 뒤): 옛 create_outing_request 와 outing_requests.meals 를 지운다.
-- 확장과 옛 함수 제거만 하며, 지금 운영 앱이 쓰는 함수는 건드리지 않는다.

drop function if exists public.confirm_outing(uuid, jsonb);
drop function if exists public.add_outing_item(uuid, text, text, text, numeric, numeric, text);

alter table public.outing_requests alter column meals drop not null;

-- 요청 생성: 20261208000400 의 함수에서 meals 만 뺐다.
create function public.create_outing_request(
  p_group_id    uuid,
  p_target_date date,
  p_budget_band integer,
  p_purposes    text[],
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

  -- 만든 사람을 넣고 중복을 없앤다.
  select array(select distinct m from unnest(coalesce(p_member_ids, '{}') || v_uid) as m) into v_members;

  if exists (
    select 1 from unnest(v_members) as m
    where not exists (select 1 from public.group_members g where g.group_id = p_group_id and g.user_id = m)
  ) then
    raise exception '그룹 멤버가 아닌 사람이 포함돼 있습니다.' using errcode = 'P0001';
  end if;

  insert into public.outing_requests (group_id, created_by, target_date, start_hour, end_hour, budget_band, purposes)
  values (p_group_id, v_uid, p_target_date, p_start_hour, p_end_hour, p_budget_band, v_purposes)
  returning id into v_id;

  insert into public.request_participants (request_id, user_id)
  select v_id, m from unnest(v_members) as m;

  return v_id;
end;
$$;

revoke execute on function public.create_outing_request(uuid, date, integer, text[], uuid[], integer, integer) from public, anon;
grant  execute on function public.create_outing_request(uuid, date, integer, text[], uuid[], integer, integer) to authenticated;
