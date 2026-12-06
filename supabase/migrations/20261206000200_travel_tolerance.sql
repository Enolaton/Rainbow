-- 이동 허용도: 사람마다 그날 얼마나 움직일 수 있는지.
--   little : 적게 움직임 (한 방향 30분 이내만)
--   normal : 보통       (한 방향 60분 이내가 좋음, 넘으면 감점)
--   any    : 상관없음   (이동시간으로 감점하지 않음)
-- 값의 의미(분)는 앱(src/lib/travel.ts)이 정하고, DB 는 허용 값만 지킨다.

alter table public.request_inputs
  add column travel_tolerance text not null default 'normal'
  check (travel_tolerance in ('little', 'normal', 'any'));

-- 조건 저장 함수에 이동 허용도를 추가한다. 인자가 달라지므로 이전 함수를 없애고 다시 만든다.
drop function public.submit_request_input(uuid, integer, time, time, text, integer);

create function public.submit_request_input(
  p_request_id       uuid,
  p_start_place_id   integer,
  p_available_from   time,
  p_available_to     time,
  p_mood             text,
  p_budget_band      integer,
  p_travel_tolerance text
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
  if p_travel_tolerance is null or p_travel_tolerance not in ('little', 'normal', 'any') then
    raise exception '이동 허용도를 골라 주세요.' using errcode = 'P0001';
  end if;

  insert into public.request_inputs
    (request_id, user_id, start_place_id, start_lat, start_lng, available_from, available_to,
     mood, budget_band, travel_tolerance)
  values
    (p_request_id, v_uid, v_place.id, round(v_place.lat::numeric, 3), round(v_place.lng::numeric, 3),
     p_available_from, p_available_to, p_mood, p_budget_band, p_travel_tolerance)
  on conflict (request_id, user_id) do update
    set start_place_id   = excluded.start_place_id,
        start_lat        = excluded.start_lat,
        start_lng        = excluded.start_lng,
        available_from   = excluded.available_from,
        available_to     = excluded.available_to,
        mood             = excluded.mood,
        budget_band      = excluded.budget_band,
        travel_tolerance = excluded.travel_tolerance;

  update public.request_participants
  set submitted_at = now()
  where request_id = p_request_id and user_id = v_uid;
end;
$$;

revoke execute on function public.submit_request_input(uuid, integer, time, time, text, integer, text) from public, anon;
grant  execute on function public.submit_request_input(uuid, integer, time, time, text, integer, text) to authenticated;
