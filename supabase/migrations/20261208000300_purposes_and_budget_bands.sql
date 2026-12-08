-- 일정(나들이 요청) 입력 개편.
--  - 일정 목적: 3택1(식사/놀거리/둘 다) → 일곱 가지 중 최대 3개(비워 두면 '골고루').
--  - 1인 예산: 4단계 → 5단계(2만원 이하, 2~4, 4~7, 7~10, 10만원 이상).
-- 끼니 구성은 요청 때 묻지 않지만 컬럼은 그대로 둔다(앱이 전체 값을 넣는다).

-- 예산대 값이 바뀌므로 기존 값을 새 단계로 옮긴다.
--   옛 1(3만원 이하)→2(2~4만원)  옛 2(3~6만원)→3(4~7만원)  옛 3(6~10만원)→4(7~10만원)  옛 4(10만원 이상)→5(10만원 이상)
-- 제약 이름에 기대지 않으려고 budget_band 를 검사하는 check 제약을 찾아 지운다.
do $$
declare
  c record;
begin
  for c in
    select con.conrelid::regclass as tbl, con.conname
    from pg_constraint con
    where con.contype = 'c'
      and con.conrelid in ('public.profiles'::regclass, 'public.outing_requests'::regclass)
      and pg_get_constraintdef(con.oid) like '%budget_band%'
  loop
    execute format('alter table %s drop constraint %I', c.tbl, c.conname);
  end loop;
end
$$;

update public.profiles
set budget_band = case budget_band when 1 then 2 when 2 then 3 when 3 then 4 when 4 then 5 end
where budget_band is not null;

update public.outing_requests
set budget_band = case budget_band when 1 then 2 when 2 then 3 when 3 then 4 when 4 then 5 end;

alter table public.profiles
  add constraint profiles_budget_band_check check (budget_band between 1 and 5);
alter table public.outing_requests
  add constraint outing_requests_budget_band_check check (budget_band between 1 and 5);

-- 일정 목적: 단일 값 → 배열. 옛 값은 가까운 새 목적으로 옮긴다(식사 → 식사·술, 놀거리 → 액티비티·산책·전시, 둘 다 → 골고루).
alter table public.outing_requests
  add column purposes text[] not null default '{}';

update public.outing_requests
set purposes = case purpose
  when 'food' then array['meal']
  when 'play' then array['activity', 'walk', 'culture']
  else '{}'::text[]
end;

alter table public.outing_requests
  drop column purpose,
  add constraint outing_requests_purposes_check check (
    cardinality(purposes) <= 3
    and purposes <@ array['meal', 'cafe', 'walk', 'culture', 'show', 'activity', 'shopping']::text[]
  ),
  alter column purposes drop default;

-- 요청 생성: 목적을 배열로 받는 함수로 바꾼다.
drop function public.create_outing_request(uuid, date, integer, text, text[], uuid[]);

create function public.create_outing_request(
  p_group_id    uuid,
  p_target_date date,
  p_budget_band integer,
  p_purposes    text[],
  p_meals       text[],
  p_member_ids  uuid[]
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid      uuid := (select auth.uid());
  v_today    date := (now() at time zone 'Asia/Seoul')::date;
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

  insert into public.outing_requests (group_id, created_by, target_date, budget_band, purposes, meals)
  values (p_group_id, v_uid, p_target_date, p_budget_band, v_purposes, v_meals)
  returning id into v_id;

  insert into public.request_participants (request_id, user_id)
  select v_id, m from unnest(v_members) as m;

  return v_id;
end;
$$;

revoke execute on function public.create_outing_request(uuid, date, integer, text[], text[], uuid[]) from public, anon;
grant  execute on function public.create_outing_request(uuid, date, integer, text[], text[], uuid[]) to authenticated;
