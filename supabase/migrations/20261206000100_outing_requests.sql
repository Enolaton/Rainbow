-- 나들이 요청: 날짜·동행 인원·참여 멤버를 정하고, 참여자가 각자 그날 조건을 입력한다.
--
-- 요청 생성과 조건 저장은 RPC 로만 한다. 날짜·인원·멤버 소속·값 범위를 한 트랜잭션에서 검증하고,
-- 클라이언트가 직접 insert/update 로 우회하지 못하게 해당 정책을 없앤다.
-- (읽기 정책과, 본인 행 삭제 정책은 그대로 둔다.)

-- 출발지는 121곳 중 고른 장소로 받는다. 좌표는 그 장소의 대표점을 소수점 3자리로 반올림해 저장한다.
alter table public.request_inputs
  add column start_place_id integer references public.places(id) on delete set null;

drop policy outing_requests_insert on public.outing_requests;
drop policy outing_requests_update on public.outing_requests;
drop policy participants_insert    on public.request_participants;
drop policy participants_update    on public.request_participants;
drop policy inputs_insert          on public.request_inputs;
drop policy inputs_update          on public.request_inputs;

-- 요청 생성. 만든 사람은 항상 참여자에 포함된다. 참여 인원 + 비회원 동행이 그룹 정원을 넘지 못한다.
create function public.create_outing_request(
  p_group_id    uuid,
  p_target_date date,
  p_guest_count integer,
  p_member_ids  uuid[]
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid     uuid := (select auth.uid());
  v_group   public.groups%rowtype;
  v_today   date := (now() at time zone 'Asia/Seoul')::date;
  v_members uuid[];
  v_id      uuid;
begin
  if v_uid is null then
    raise exception '로그인이 필요합니다.' using errcode = '28000';
  end if;

  select * into v_group from public.groups where id = p_group_id;
  if not found or not exists (
    select 1 from public.group_members where group_id = p_group_id and user_id = v_uid
  ) then
    raise exception '이 그룹의 멤버가 아닙니다.' using errcode = 'P0002';
  end if;

  if p_target_date is null or p_target_date < v_today or p_target_date > v_today + 90 then
    raise exception '날짜는 오늘부터 90일 안에서 골라 주세요.' using errcode = 'P0001';
  end if;
  if p_guest_count is null or p_guest_count < 0 then
    raise exception '비회원 동행 인원이 올바르지 않습니다.' using errcode = 'P0001';
  end if;

  -- 만든 사람을 넣고 중복을 없앤다.
  select array(select distinct m from unnest(coalesce(p_member_ids, '{}') || v_uid) as m) into v_members;

  if exists (
    select 1 from unnest(v_members) as m
    where not exists (select 1 from public.group_members g where g.group_id = p_group_id and g.user_id = m)
  ) then
    raise exception '그룹 멤버가 아닌 사람이 포함돼 있습니다.' using errcode = 'P0001';
  end if;

  if cardinality(v_members) + p_guest_count > v_group.max_members then
    raise exception '참여 인원과 비회원 동행을 합쳐 % 명을 넘을 수 없습니다.', v_group.max_members using errcode = 'P0001';
  end if;

  insert into public.outing_requests (group_id, created_by, target_date, guest_count)
  values (p_group_id, v_uid, p_target_date, p_guest_count)
  returning id into v_id;

  insert into public.request_participants (request_id, user_id)
  select v_id, m from unnest(v_members) as m;

  return v_id;
end;
$$;

-- 내 조건 저장(처음 입력과 수정 모두). 참여자만 저장할 수 있고, 저장하면 입력 완료로 표시된다.
create function public.submit_request_input(
  p_request_id     uuid,
  p_start_place_id integer,
  p_available_from time,
  p_available_to   time,
  p_mood           text,
  p_budget_band    integer
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid   uuid := (select auth.uid());
  v_place public.places%rowtype;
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

  select * into v_place from public.places where id = p_start_place_id;
  if not found or v_place.lat is null or v_place.lng is null then
    raise exception '출발지를 골라 주세요.' using errcode = 'P0001';
  end if;
  if p_available_from is null or p_available_to is null or p_available_from >= p_available_to then
    raise exception '가능 시간은 시작이 끝보다 빨라야 합니다.' using errcode = 'P0001';
  end if;
  if p_mood is null or p_mood not in ('calm', 'lively', 'new', 'food') then
    raise exception '기분을 골라 주세요.' using errcode = 'P0001';
  end if;
  if p_budget_band is null or p_budget_band not between 1 and 4 then
    raise exception '예산을 골라 주세요.' using errcode = 'P0001';
  end if;

  insert into public.request_inputs
    (request_id, user_id, start_place_id, start_lat, start_lng, available_from, available_to, mood, budget_band)
  values
    (p_request_id, v_uid, v_place.id, round(v_place.lat::numeric, 3), round(v_place.lng::numeric, 3),
     p_available_from, p_available_to, p_mood, p_budget_band)
  on conflict (request_id, user_id) do update
    set start_place_id = excluded.start_place_id,
        start_lat      = excluded.start_lat,
        start_lng      = excluded.start_lng,
        available_from = excluded.available_from,
        available_to   = excluded.available_to,
        mood           = excluded.mood,
        budget_band    = excluded.budget_band;

  update public.request_participants
  set submitted_at = now()
  where request_id = p_request_id and user_id = v_uid;
end;
$$;

revoke execute on function public.create_outing_request(uuid, date, integer, uuid[])                   from public, anon;
revoke execute on function public.submit_request_input(uuid, integer, time, time, text, integer)       from public, anon;
grant  execute on function public.create_outing_request(uuid, date, integer, uuid[])                   to authenticated;
grant  execute on function public.submit_request_input(uuid, integer, time, time, text, integer)       to authenticated;
