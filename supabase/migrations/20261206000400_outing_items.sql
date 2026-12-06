-- 확정된 나들이 일정.
-- 추천 3곳에 참여자가 투표하고(votes), 요청을 만든 사람이 주 장소와 주변 식당·카페를 순서대로 골라 확정한다.
-- 일정은 그룹원 모두가 읽고, 쓰기는 확정 함수(confirm_outing)로만 한다. 시간 배정은 없고 순서만 있다.

create table public.outing_items (
  id          uuid primary key default gen_random_uuid(),
  request_id  uuid not null references public.outing_requests(id) on delete cascade,
  position    smallint not null check (position between 1 and 12),
  kind        text not null check (kind in ('main', 'lunch', 'dinner', 'cafe', 'drink')),
  place_id    integer references public.places(id) on delete set null,  -- 추천 121곳 중 하나일 때(main)
  name        text not null check (char_length(name) between 1 and 60),
  address     text check (address is null or char_length(address) <= 100),
  lat         numeric(6,3) not null check (lat between 33 and 39),
  lng         numeric(7,3) not null check (lng between 124 and 132),
  url         text check (url is null or url ~ '^https://place\.map\.kakao\.com/'),
  unique (request_id, position)
);

alter table public.outing_items enable row level security;

create policy outing_items_select on public.outing_items for select to authenticated
  using (private.is_request_member(request_id));

revoke insert, update, delete on public.outing_items from anon, authenticated;

-- 투표: 추천 순번(1~3)을 고른다. 확정 전까지 바꿀 수 있다.
create function public.cast_vote(p_recommendation_id uuid, p_choice integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_request uuid;
  v_status text;
  v_count integer;
begin
  if v_uid is null then
    raise exception '로그인이 필요합니다.' using errcode = '28000';
  end if;

  select rec.request_id, r.status, jsonb_array_length(rec.result -> 'places')
    into v_request, v_status, v_count
  from public.recommendations rec
  join public.outing_requests r on r.id = rec.request_id
  where rec.id = p_recommendation_id;

  if v_request is null or not exists (
    select 1 from public.request_participants where request_id = v_request and user_id = v_uid
  ) then
    raise exception '투표할 수 있는 추천이 아닙니다.' using errcode = 'P0002';
  end if;
  if v_status <> 'recommended' then
    raise exception '이미 확정됐거나 추천 전인 요청이에요.' using errcode = 'P0001';
  end if;
  if p_choice is null or p_choice < 1 or p_choice > v_count then
    raise exception '추천 순번을 골라 주세요.' using errcode = 'P0001';
  end if;

  insert into public.votes (recommendation_id, user_id, choice)
  values (p_recommendation_id, v_uid, p_choice)
  on conflict (recommendation_id, user_id) do update set choice = excluded.choice, voted_at = now();
end;
$$;

-- 일정 확정(수정 포함). 요청을 만든 사람만, 추천이 나온 뒤에만 할 수 있다.
-- p_items: [{kind, place_id?, name, address?, lat, lng, url?}] 순서대로 1..n 번이 된다. 첫 항목은 주 장소(main)여야 한다.
create function public.confirm_outing(p_request_id uuid, p_items jsonb)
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
  if p_items -> 0 ->> 'kind' <> 'main' then
    raise exception '첫 일정은 추천 장소여야 해요.' using errcode = 'P0001';
  end if;

  delete from public.outing_items where request_id = p_request_id;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_i := v_i + 1;
    if v_item ->> 'kind' = 'main' and v_i > 1 then
      raise exception '추천 장소는 첫 일정으로만 넣을 수 있어요.' using errcode = 'P0001';
    end if;
    insert into public.outing_items (request_id, position, kind, place_id, name, address, lat, lng, url)
    values (
      p_request_id,
      v_i,
      v_item ->> 'kind',
      nullif(v_item ->> 'place_id', '')::integer,
      btrim(v_item ->> 'name'),
      nullif(btrim(coalesce(v_item ->> 'address', '')), ''),
      round((v_item ->> 'lat')::numeric, 3),
      round((v_item ->> 'lng')::numeric, 3),
      nullif(v_item ->> 'url', '')
    );
  end loop;

  update public.outing_requests set status = 'confirmed' where id = p_request_id;
end;
$$;

revoke execute on function public.cast_vote(uuid, integer)       from public, anon;
revoke execute on function public.confirm_outing(uuid, jsonb)    from public, anon;
grant  execute on function public.cast_vote(uuid, integer)       to authenticated;
grant  execute on function public.confirm_outing(uuid, jsonb)    to authenticated;
