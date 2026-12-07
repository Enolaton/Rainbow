-- 다녀온 뒤 평가(좋았어요 1 / 별로예요 -1) 저장.
-- 참여자만, 일정이 확정된 요청에서, 나들이 날짜(서울 기준)가 된 뒤에만 할 수 있고, 바꿀 수 있다.
-- 투표와 같은 votes 행의 rating 열에 저장한다. 투표를 안 한 참여자도 평가할 수 있어 choice 는 비어 있어도 된다.
-- 평가는 지금은 저장만 한다(추천 점수에 반영하는 것은 MVP 이후).

create or replace function public.rate_outing(p_recommendation_id uuid, p_rating integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_request uuid;
  v_status text;
  v_date date;
begin
  if v_uid is null then
    raise exception '로그인이 필요합니다.' using errcode = '28000';
  end if;

  select rec.request_id, r.status, r.target_date
    into v_request, v_status, v_date
  from public.recommendations rec
  join public.outing_requests r on r.id = rec.request_id
  where rec.id = p_recommendation_id;

  if v_request is null or not exists (
    select 1 from public.request_participants where request_id = v_request and user_id = v_uid
  ) then
    raise exception '평가할 수 있는 나들이가 아닙니다.' using errcode = 'P0002';
  end if;
  if v_status <> 'confirmed' then
    raise exception '일정이 확정된 나들이만 평가할 수 있어요.' using errcode = 'P0001';
  end if;
  if v_date > (now() at time zone 'Asia/Seoul')::date then
    raise exception '나들이 날짜가 된 뒤에 평가할 수 있어요.' using errcode = 'P0001';
  end if;
  if p_rating is null or p_rating not in (-1, 1) then
    raise exception '좋았어요 또는 별로예요를 골라 주세요.' using errcode = 'P0001';
  end if;

  insert into public.votes (recommendation_id, user_id, rating)
  values (p_recommendation_id, v_uid, p_rating)
  on conflict (recommendation_id, user_id) do update set rating = excluded.rating;
end;
$$;

revoke execute on function public.rate_outing(uuid, integer) from public, anon;
grant  execute on function public.rate_outing(uuid, integer) to authenticated;

-- votes 는 cast_vote / rate_outing 으로만 쓴다. 정책만으로는 평가를 아무 때나(확정 전에도) 직접 쓸 수 있어 직접 쓰기 권한을 거둔다.
-- 읽기와 탈퇴·모임 나가기 때의 삭제(보안 정의자 함수와 cascade)는 그대로다.
revoke insert, update on public.votes from anon, authenticated;
