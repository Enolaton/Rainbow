-- 일정 항목 구조 4단계: 마감·전원 반응 시 닫기·자동 확정·다시 선택 (docs/ITEMS_DESIGN.md §7 "제한 시간·마감 규칙").
--  - 항목을 열 때 만든 사람이 마감(1~24시간)을 정할 수 있다(deadline_at). 마감은 읽을 때 판정한다(주기 작업 없음).
--  - 투표자 전원이 모든 카드에 반응했거나 마감이 지나면 항목이 닫힌다(settle). 결과가 하나이고 기준(투표자의 절반 이상)을
--    넘으면 자동으로 확정하고(confirm_how = 'auto'), 동률이거나 기준 미달이면 'closed' 로 두고 만든 사람이 정한다.
--  - 닫힌 항목에서 만든 사람은 "다시 선택"(reselect_outing_item)으로 새 카드를 이어 받아 다시 반응받거나, 최다 좋아요로 정한다.
--  - 분류 반응 학습에 쓰는 분류별 집계(item_group_scores)를 만든 사람에게만 알려 준다(개인 반응은 노출하지 않는다).
-- 확장만 한다(옛 앱은 status 'closed' 를 읽지 않고 confirmed 만 읽는다). open_outing_item 은 인자를 하나 더 받는다(기본값 null).

-- ---------------------------------------------------------------------
-- 표
-- ---------------------------------------------------------------------

alter table public.outing_items drop constraint if exists outing_items_status_check;
alter table public.outing_items
  add constraint outing_items_status_check check (status in ('collecting', 'reacting', 'closed', 'confirmed'));

alter table public.outing_items
  add column deadline_at  timestamptz,                                                    -- 투표 마감. null 이면 마감 없음
  add column closed_at    timestamptz,                                                    -- 투표가 닫힌 시각(또는 정한 시각)
  add column close_reason text check (close_reason in ('all_reacted', 'deadline')),      -- 왜 닫혔는지
  add column confirm_how  text check (confirm_how in ('creator', 'auto')),                -- 누가 정했는지(자동 확정이면 화면에 결과를 안내한다)
  add column final_likes  smallint check (final_likes >= 0);                              -- 정해진 카드의 좋아요 수

-- "다시 선택"으로 카드가 이어 붙어도 되게 한도를 넓힌다(처음 묶음은 여전히 1~20장, 다시 선택 한 번에 1~20장, 합계 40장까지).
alter table public.item_cards drop constraint if exists item_cards_ord_check;
alter table public.item_cards add constraint item_cards_ord_check check (ord between 1 and 40);

-- ---------------------------------------------------------------------
-- 내부 함수
-- ---------------------------------------------------------------------

-- 카드 묶음을 검증해 저장한다. p_start 는 첫 카드의 번호(처음 묶음은 1, 다시 선택은 기존 마지막 번호 + 1).
create function private.insert_item_cards(p_item_id uuid, p_start integer, p_cards jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_card jsonb;
  v_i    integer := 0;
  v_name text;
  v_lat  numeric;
  v_lng  numeric;
  v_url  text;
begin
  for v_card in select * from jsonb_array_elements(p_cards) loop
    v_i := v_i + 1;
    v_name := left(btrim(coalesce(v_card ->> 'name', '')), 60);
    if v_name = '' then
      raise exception '후보 정보가 올바르지 않아요.' using errcode = 'P0001';
    end if;
    begin
      v_lat := (v_card ->> 'lat')::numeric;
      v_lng := (v_card ->> 'lng')::numeric;
    exception when others then
      raise exception '후보 위치가 올바르지 않아요.' using errcode = 'P0001';
    end;
    if v_lat is null or v_lng is null or v_lat not between 33 and 39 or v_lng not between 124 and 132 then
      raise exception '후보 위치가 올바르지 않아요.' using errcode = 'P0001';
    end if;
    v_url := nullif(v_card ->> 'url', '');
    if v_url is not null and v_url !~ '^https://place\.map\.kakao\.com/' then
      raise exception '후보 정보가 올바르지 않아요.' using errcode = 'P0001';
    end if;

    insert into public.item_cards (item_id, ord, name, address, lat, lng, url, label, grp, reason)
    values (
      p_item_id,
      p_start + v_i - 1,
      v_name,
      nullif(left(btrim(coalesce(v_card ->> 'address', '')), 100), ''),
      round(v_lat, 3),
      round(v_lng, 3),
      v_url,
      nullif(left(btrim(coalesce(v_card ->> 'label', '')), 40), ''),
      nullif(left(btrim(coalesce(v_card ->> 'grp', '')), 20), ''),
      nullif(left(btrim(coalesce(v_card ->> 'reason', '')), 60), '')
    );
  end loop;
end;
$$;

-- 투표를 닫을 때인지 보고 닫는다. 닫을 때는 투표자 전원이 모든 카드에 반응했거나 마감이 지났을 때다.
-- 결과가 하나이고 좋아요가 기준(투표자의 절반 이상) 이상이면 자동으로 확정한다. 그렇지 않으면 'closed' 로 둔다.
-- 반환: 지금 상태('reacting' | 'closed' | 'confirmed'). 이미 닫혔거나 확정된 항목은 그대로 둔다.
create function private.settle_item(p_item_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_item   public.outing_items%rowtype;
  v_total  integer;
  v_voters integer;
  v_all    boolean;
  v_due    boolean;
  v_reason text;
  v_max    integer;
  v_tops   integer;
  v_top    uuid;
  v_needed integer;
  v_card   public.item_cards%rowtype;
begin
  select * into v_item from public.outing_items where id = p_item_id for update;
  if not found then
    return null;
  end if;
  if v_item.status <> 'reacting' then
    return v_item.status;
  end if;

  select count(*) into v_total from public.item_cards where item_id = p_item_id;
  select count(*), coalesce(bool_and(reacted >= v_total), false) into v_voters, v_all
  from public.item_voters where item_id = p_item_id;
  v_due := v_item.deadline_at is not null and v_item.deadline_at <= now();

  if not (v_all or v_due) then
    return 'reacting';
  end if;
  v_reason := case when v_all then 'all_reacted' else 'deadline' end;

  with l as (
    select c.id, count(*) filter (where r.reaction = 'like') as n
    from public.item_cards c left join public.item_reactions r on r.card_id = c.id
    where c.item_id = p_item_id
    group by c.id
  )
  select coalesce(max(n), 0),
         count(*) filter (where n = (select max(n) from l)),
         (array_agg(id) filter (where n = (select max(n) from l)))[1]
  into v_max, v_tops, v_top
  from l;

  v_needed := (v_voters + 1) / 2;  -- 투표자의 절반 이상(올림)

  if v_max >= 1 and v_max >= v_needed and v_tops = 1 then
    select * into v_card from public.item_cards where id = v_top;
    update public.outing_items
    set name = v_card.name, address = v_card.address, lat = v_card.lat, lng = v_card.lng, url = v_card.url,
        status = 'confirmed', closed_at = now(), close_reason = v_reason, confirm_how = 'auto', final_likes = v_max
    where id = p_item_id;
    return 'confirmed';
  end if;

  update public.outing_items
  set status = 'closed', closed_at = now(), close_reason = v_reason
  where id = p_item_id;
  return 'closed';
end;
$$;

revoke all on function private.insert_item_cards(uuid, integer, jsonb), private.settle_item(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 공개 함수
-- ---------------------------------------------------------------------

-- 마감이 지났거나 전원이 반응했는지 보고 닫는다. 모임원 누구나 부를 수 있고(멱등), 닫을 조건이 아니면 아무것도 하지 않는다.
-- 화면을 열 때와 마감 시각이 되었을 때 브라우저가 부른다.
create function public.settle_outing_item(p_item_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_req uuid;
begin
  if v_uid is null then
    raise exception '로그인이 필요합니다.' using errcode = '28000';
  end if;
  select request_id into v_req from public.outing_items where id = p_item_id;
  if v_req is null or not private.is_request_member(v_req) then
    raise exception '볼 수 있는 항목이 아닙니다.' using errcode = 'P0002';
  end if;
  return private.settle_item(p_item_id);
end;
$$;

-- 항목을 열고 카드 묶음과 마감을 저장한다(인자 하나 추가: p_deadline_hours, 1~24, null 이면 마감 없음).
drop function public.open_outing_item(uuid, text, jsonb);
create function public.open_outing_item(p_request_id uuid, p_kind text, p_cards jsonb, p_deadline_hours integer default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid   uuid := (select auth.uid());
  v_req   public.outing_requests%rowtype;
  v_n     integer;
  v_item  uuid;
begin
  if v_uid is null then
    raise exception '로그인이 필요합니다.' using errcode = '28000';
  end if;

  select * into v_req from public.outing_requests where id = p_request_id for update;
  if not found or v_req.created_by <> v_uid then
    raise exception '항목을 열 수 있는 사람이 아닙니다.' using errcode = 'P0002';
  end if;
  if v_req.status <> 'confirmed' then
    raise exception '첫 장소를 확정한 뒤에 항목을 열 수 있어요.' using errcode = 'P0001';
  end if;
  if p_kind is null or p_kind not in ('restaurant', 'cafe', 'park', 'shopping', 'culture', 'drink', 'activity') then
    raise exception '항목 종류를 골라 주세요.' using errcode = 'P0001';
  end if;
  if p_cards is null or jsonb_typeof(p_cards) <> 'array' or jsonb_array_length(p_cards) not between 1 and 20 then
    raise exception '후보 카드는 1~20장이어야 해요.' using errcode = 'P0001';
  end if;
  if p_deadline_hours is not null and p_deadline_hours not between 1 and 24 then
    raise exception '마감은 1~24시간 중에서 골라 주세요.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.outing_items where request_id = p_request_id and status <> 'confirmed') then
    raise exception '투표 중인 항목을 먼저 정하거나 취소해 주세요.' using errcode = 'P0001';
  end if;

  select count(*) into v_n from public.outing_items where request_id = p_request_id;
  if v_n < 1 then
    raise exception '첫 장소를 확정한 뒤에 항목을 열 수 있어요.' using errcode = 'P0001';
  end if;
  if v_n >= 12 then
    raise exception '일정은 12곳까지 담을 수 있어요.' using errcode = 'P0001';
  end if;

  insert into public.outing_items (request_id, position, kind, status, deadline_at)
  values (
    p_request_id, v_n + 1, p_kind, 'reacting',
    case when p_deadline_hours is null then null else now() + make_interval(hours => p_deadline_hours) end
  )
  returning id into v_item;

  -- 투표자 고정: 이 시점의 참여자 모두(진행 중 합류한 사람은 다음 항목부터 들어간다).
  insert into public.item_voters (item_id, user_id)
  select v_item, user_id from public.request_participants where request_id = p_request_id;

  perform private.insert_item_cards(v_item, 1, p_cards);
  return v_item;
end;
$$;

-- 카드에 반응한다(바꿀 수 있다). 항목이 열릴 때 명단에 든 투표자만, 투표 중이고 마감 전인 항목에만.
-- 내가 모든 카드에 반응했으면 투표를 닫을 때인지 본다(전원이 반응했으면 마감 전이라도 닫는다).
create or replace function public.react_card(p_card_id uuid, p_reaction text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid      uuid := (select auth.uid());
  v_item     uuid;
  v_status   text;
  v_deadline timestamptz;
  v_total    integer;
  v_reacted  integer;
begin
  if v_uid is null then
    raise exception '로그인이 필요합니다.' using errcode = '28000';
  end if;
  if p_reaction is null or p_reaction not in ('like', 'dislike', 'hold') then
    raise exception '반응을 골라 주세요.' using errcode = 'P0001';
  end if;

  select c.item_id, i.status, i.deadline_at into v_item, v_status, v_deadline
  from public.item_cards c join public.outing_items i on i.id = c.item_id
  where c.id = p_card_id;

  if v_item is null or not exists (
    select 1 from public.item_voters where item_id = v_item and user_id = v_uid
  ) then
    raise exception '반응할 수 있는 카드가 아닙니다.' using errcode = 'P0002';
  end if;
  if v_status <> 'reacting' then
    raise exception '이미 정해졌거나 닫힌 항목이에요.' using errcode = 'P0001';
  end if;
  if v_deadline is not null and v_deadline <= now() then
    raise exception '투표가 마감됐어요.' using errcode = 'P0001';
  end if;

  -- 같은 사람·같은 항목의 저장을 한 줄로 세운다(트랜잭션이 끝나면 풀린다).
  perform pg_advisory_xact_lock(hashtextextended(v_item::text || ':' || v_uid::text, 0));

  insert into public.item_reactions (card_id, user_id, reaction)
  values (p_card_id, v_uid, p_reaction)
  on conflict (card_id, user_id) do update set reaction = excluded.reaction, updated_at = now();

  select count(*) into v_reacted
  from public.item_reactions r join public.item_cards c on c.id = r.card_id
  where c.item_id = v_item and r.user_id = v_uid;

  update public.item_voters set reacted = v_reacted where item_id = v_item and user_id = v_uid;

  select count(*) into v_total from public.item_cards where item_id = v_item;
  if v_reacted >= v_total then
    perform private.settle_item(v_item);
  end if;
end;
$$;

-- 카드별 좋아요 수. 투표 중에는 내가 모든 카드에 반응한 뒤에만 알려 준다(먼저 보면 다른 사람의 선택에 끌리기 쉽다).
-- 닫히거나 확정된 항목은 모임원 모두에게 알려 준다(결과 안내).
-- 반환: {mine_done, cards: [{id, likes}] | null}
create or replace function public.item_tally(p_item_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid    uuid := (select auth.uid());
  v_req    uuid;
  v_status text;
  v_total  integer;
  v_mine   smallint;
  v_cards  jsonb;
begin
  if v_uid is null then
    raise exception '로그인이 필요합니다.' using errcode = '28000';
  end if;
  select request_id, status into v_req, v_status from public.outing_items where id = p_item_id;
  if v_req is null or not private.is_request_member(v_req) then
    raise exception '볼 수 있는 항목이 아닙니다.' using errcode = 'P0002';
  end if;

  select count(*) into v_total from public.item_cards where item_id = p_item_id;
  select reacted into v_mine from public.item_voters where item_id = p_item_id and user_id = v_uid;

  if v_status = 'reacting' and (v_mine is null or v_mine < v_total) then
    return jsonb_build_object('mine_done', false, 'cards', null);
  end if;

  select jsonb_agg(jsonb_build_object('id', c.id, 'likes', coalesce(l.n, 0)) order by c.ord)
    into v_cards
  from public.item_cards c
  left join (
    select r.card_id, count(*) as n from public.item_reactions r where r.reaction = 'like' group by r.card_id
  ) l on l.card_id = c.id
  where c.item_id = p_item_id;

  return jsonb_build_object('mine_done', true, 'cards', v_cards);
end;
$$;

-- 만든 사람이 카드 하나로 항목을 확정한다. 좋아요가 가장 많은 카드(동률이면 그중 하나)만, 좋아요가 1개 이상일 때만.
-- 투표 중이거나 닫힌(동률·기준 미달) 항목에서 쓸 수 있다.
create or replace function public.confirm_outing_item(p_item_id uuid, p_card_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid    uuid := (select auth.uid());
  v_item   public.outing_items%rowtype;
  v_req    public.outing_requests%rowtype;
  v_card   public.item_cards%rowtype;
  v_likes  integer;
  v_max    integer;
begin
  if v_uid is null then
    raise exception '로그인이 필요합니다.' using errcode = '28000';
  end if;

  select * into v_item from public.outing_items where id = p_item_id for update;
  if not found then
    raise exception '항목을 찾을 수 없어요.' using errcode = 'P0002';
  end if;
  select * into v_req from public.outing_requests where id = v_item.request_id;
  if v_req.created_by <> v_uid then
    raise exception '항목을 정할 수 있는 사람이 아닙니다.' using errcode = 'P0002';
  end if;
  if v_item.status not in ('reacting', 'closed') then
    raise exception '이미 정해졌거나 닫힌 항목이에요.' using errcode = 'P0001';
  end if;

  select * into v_card from public.item_cards where id = p_card_id and item_id = p_item_id;
  if not found then
    raise exception '고를 수 있는 카드가 아닙니다.' using errcode = 'P0001';
  end if;

  select coalesce(max(n), 0) into v_max from (
    select count(*) filter (where r.reaction = 'like') as n
    from public.item_cards c left join public.item_reactions r on r.card_id = c.id
    where c.item_id = p_item_id group by c.id
  ) t;
  select count(*) into v_likes from public.item_reactions where card_id = p_card_id and reaction = 'like';

  if v_max < 1 then
    raise exception '좋아요를 받은 카드가 아직 없어요.' using errcode = 'P0001';
  end if;
  if v_likes < v_max then
    raise exception '좋아요가 가장 많은 카드 중에서 골라 주세요.' using errcode = 'P0001';
  end if;

  update public.outing_items
  set name = v_card.name, address = v_card.address, lat = v_card.lat, lng = v_card.lng, url = v_card.url,
      status = 'confirmed', closed_at = coalesce(closed_at, now()), confirm_how = 'creator', final_likes = v_likes
  where id = p_item_id;
end;
$$;

-- 닫힌 항목(동률·기준 미달)에서 새 카드를 이어 받아 다시 반응받는다. 이전 반응은 그대로 두고 투표자 명단도 그대로다.
-- p_cards 는 1~20장, 합계 40장까지. 마감은 다시 정한다(1~24시간, null 이면 마감 없음).
create function public.reselect_outing_item(p_item_id uuid, p_cards jsonb, p_deadline_hours integer default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid   uuid := (select auth.uid());
  v_item  public.outing_items%rowtype;
  v_req   public.outing_requests%rowtype;
  v_last  integer;
begin
  if v_uid is null then
    raise exception '로그인이 필요합니다.' using errcode = '28000';
  end if;

  select * into v_item from public.outing_items where id = p_item_id for update;
  if not found then
    raise exception '항목을 찾을 수 없어요.' using errcode = 'P0002';
  end if;
  select * into v_req from public.outing_requests where id = v_item.request_id;
  if v_req.created_by <> v_uid then
    raise exception '다시 선택할 수 있는 사람이 아닙니다.' using errcode = 'P0002';
  end if;
  if v_item.status <> 'closed' then
    raise exception '투표가 닫힌 항목에서만 다시 선택할 수 있어요.' using errcode = 'P0001';
  end if;
  if p_cards is null or jsonb_typeof(p_cards) <> 'array' or jsonb_array_length(p_cards) not between 1 and 20 then
    raise exception '새 후보 카드는 1~20장이어야 해요.' using errcode = 'P0001';
  end if;
  if p_deadline_hours is not null and p_deadline_hours not between 1 and 24 then
    raise exception '마감은 1~24시간 중에서 골라 주세요.' using errcode = 'P0001';
  end if;

  select coalesce(max(ord), 0) into v_last from public.item_cards where item_id = p_item_id;
  if v_last + jsonb_array_length(p_cards) > 40 then
    raise exception '더 받을 후보가 없어요. 지금까지의 최다 좋아요로 정하거나 항목을 취소해 주세요.' using errcode = 'P0001';
  end if;

  perform private.insert_item_cards(p_item_id, v_last + 1, p_cards);

  update public.outing_items
  set status = 'reacting', closed_at = null, close_reason = null,
      deadline_at = case when p_deadline_hours is null then null else now() + make_interval(hours => p_deadline_hours) end
  where id = p_item_id;
end;
$$;

-- 분류(grp)별 반응 합계. 학습(다음 카드 순서)에만 쓰고 만든 사람에게만 알려 준다. 누가 눌렀는지는 알 수 없다.
-- 반환: [{grp, likes, dislikes, holds}]
create function public.item_group_scores(p_item_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_req public.outing_requests%rowtype;
begin
  if v_uid is null then
    raise exception '로그인이 필요합니다.' using errcode = '28000';
  end if;
  select r.* into v_req
  from public.outing_requests r join public.outing_items i on i.request_id = r.id
  where i.id = p_item_id;
  if not found or v_req.created_by <> v_uid then
    raise exception '볼 수 있는 항목이 아닙니다.' using errcode = 'P0002';
  end if;

  return coalesce((
    select jsonb_agg(jsonb_build_object('grp', t.grp, 'likes', t.likes, 'dislikes', t.dislikes, 'holds', t.holds))
    from (
      select c.grp,
             count(*) filter (where r.reaction = 'like') as likes,
             count(*) filter (where r.reaction = 'dislike') as dislikes,
             count(*) filter (where r.reaction = 'hold') as holds
      from public.item_cards c join public.item_reactions r on r.card_id = c.id
      where c.item_id = p_item_id and c.grp is not null
      group by c.grp
    ) t
  ), '[]'::jsonb);
end;
$$;

-- 투표 중이거나 닫힌 항목을 취소한다(카드와 반응도 함께 지워진다). 만든 사람만.
create or replace function public.cancel_outing_item(p_request_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_req public.outing_requests%rowtype;
begin
  if v_uid is null then
    raise exception '로그인이 필요합니다.' using errcode = '28000';
  end if;
  select * into v_req from public.outing_requests where id = p_request_id for update;
  if not found or v_req.created_by <> v_uid then
    raise exception '항목을 취소할 수 있는 사람이 아닙니다.' using errcode = 'P0002';
  end if;
  delete from public.outing_items where request_id = p_request_id and status in ('reacting', 'closed');
  if not found then
    raise exception '투표 중인 항목이 없어요.' using errcode = 'P0001';
  end if;
end;
$$;

revoke all on function public.settle_outing_item(uuid), public.open_outing_item(uuid, text, jsonb, integer),
  public.reselect_outing_item(uuid, jsonb, integer), public.item_group_scores(uuid) from public, anon;
grant execute on function public.settle_outing_item(uuid), public.open_outing_item(uuid, text, jsonb, integer),
  public.reselect_outing_item(uuid, jsonb, integer), public.item_group_scores(uuid) to authenticated;
