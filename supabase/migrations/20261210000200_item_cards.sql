-- 일정 항목 구조 3단계: 카드 반응과 다수결 (docs/ITEMS_DESIGN.md §2·§7).
--  - 항목을 열면(open_outing_item) 후보 카드 묶음과 그 시점의 투표자 명단이 저장된다(status = 'reacting').
--  - 투표자는 카드마다 좋아요/싫어요/보류를 누른다(react_card). 좋아요가 표다.
--  - 만든 사람이 좋아요가 가장 많은 카드 중 하나로 항목을 확정한다(confirm_outing_item). 동률이면 그중에서 고른다.
--  - 제한 시간·전원 반응 시 자동 닫기·자동 확정·"다시 선택"과 알림은 4단계다. 학습(분류 반응 점수)과 "더 보기"도 뒤 단계.
-- 확장만 한다(옛 add_outing_item 은 그대로 둔다). 다만 remove_outing_item 은 투표 중인 항목을 지우지 않게 고친다.

-- ---------------------------------------------------------------------
-- 표
-- ---------------------------------------------------------------------

-- 항목이 열릴 때의 투표자 명단(분모). reacted 는 그 사람이 반응한 카드 수라서 모두에게 진행 상황을 보여 줄 수 있다.
create table public.item_voters (
  item_id  uuid not null references public.outing_items(id) on delete cascade,
  user_id  uuid not null references public.profiles(id) on delete cascade,
  reacted  smallint not null default 0 check (reacted >= 0),
  primary key (item_id, user_id)
);

create table public.item_cards (
  id       uuid primary key default gen_random_uuid(),
  item_id  uuid not null references public.outing_items(id) on delete cascade,
  ord      smallint not null check (ord between 1 and 20),
  name     text not null check (char_length(name) between 1 and 60),
  address  text check (address is null or char_length(address) <= 100),
  lat      numeric(6,3) not null check (lat between 33 and 39),
  lng      numeric(7,3) not null check (lng between 124 and 132),
  url      text check (url is null or url ~ '^https://place\.map\.kakao\.com/'),
  label    text check (label is null or char_length(label) <= 40),   -- 화면에 보이는 분류. 예: 한식 · 곰탕
  grp      text check (grp is null or char_length(grp) <= 20),       -- 학습 단위가 될 큰 분류. 예: 한식
  reason   text check (reason is null or char_length(reason) <= 60), -- 이 카드를 보여 주는 이유 한 줄
  unique (item_id, ord)
);

-- 반응은 이번 일정에서만 쓰고 계정에 저장하지 않는다. 남의 반응은 보이지 않는다(본인 행만 읽는다).
create table public.item_reactions (
  card_id     uuid not null references public.item_cards(id) on delete cascade,
  user_id     uuid not null references public.profiles(id) on delete cascade,
  reaction    text not null check (reaction in ('like', 'dislike', 'hold')),
  updated_at  timestamptz not null default now(),
  primary key (card_id, user_id)
);

alter table public.item_voters    enable row level security;
alter table public.item_cards     enable row level security;
alter table public.item_reactions enable row level security;

create policy item_voters_select on public.item_voters for select to authenticated
  using (exists (
    select 1 from public.outing_items i where i.id = item_id and private.is_request_member(i.request_id)
  ));
create policy item_cards_select on public.item_cards for select to authenticated
  using (exists (
    select 1 from public.outing_items i where i.id = item_id and private.is_request_member(i.request_id)
  ));
create policy item_reactions_select on public.item_reactions for select to authenticated
  using (user_id = (select auth.uid()));

revoke insert, update, delete on public.item_voters, public.item_cards, public.item_reactions from anon, authenticated;

-- 진행 상황을 실시간으로 반영한다(항목 상태와 투표자별 반응 수).
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.outing_items, public.item_voters;
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- 함수
-- ---------------------------------------------------------------------

-- 항목을 열고 카드 묶음을 저장한다. 요청을 만든 사람만, 확정된 일정에 다른 열린 항목이 없을 때만.
-- p_cards: [{name, address?, lat, lng, url?, label?, grp?, reason?}] 순서대로 1..n 번 카드가 된다(1~20장).
create function public.open_outing_item(p_request_id uuid, p_kind text, p_cards jsonb)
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
  v_card  jsonb;
  v_i     integer := 0;
  v_name  text;
  v_lat   numeric;
  v_lng   numeric;
  v_url   text;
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

  insert into public.outing_items (request_id, position, kind, status)
  values (p_request_id, v_n + 1, p_kind, 'reacting')
  returning id into v_item;

  -- 투표자 고정: 이 시점의 참여자 모두(진행 중 합류한 사람은 다음 항목부터 들어간다).
  insert into public.item_voters (item_id, user_id)
  select v_item, user_id from public.request_participants where request_id = p_request_id;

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
      v_item,
      v_i,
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

  return v_item;
end;
$$;

-- 카드에 반응한다(바꿀 수 있다). 항목이 열릴 때 명단에 든 투표자만, 투표 중인 항목에만.
create function public.react_card(p_card_id uuid, p_reaction text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid    uuid := (select auth.uid());
  v_item   uuid;
  v_status text;
begin
  if v_uid is null then
    raise exception '로그인이 필요합니다.' using errcode = '28000';
  end if;
  if p_reaction is null or p_reaction not in ('like', 'dislike', 'hold') then
    raise exception '반응을 골라 주세요.' using errcode = 'P0001';
  end if;

  select c.item_id, i.status into v_item, v_status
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

  insert into public.item_reactions (card_id, user_id, reaction)
  values (p_card_id, v_uid, p_reaction)
  on conflict (card_id, user_id) do update set reaction = excluded.reaction, updated_at = now();

  update public.item_voters v
  set reacted = (
    select count(*) from public.item_reactions r
    join public.item_cards c on c.id = r.card_id
    where c.item_id = v_item and r.user_id = v_uid
  )
  where v.item_id = v_item and v.user_id = v_uid;
end;
$$;

-- 카드별 좋아요 수. 내가 모든 카드에 반응한 뒤에만 알려 준다(먼저 보면 다른 사람의 선택에 끌리기 쉽다).
-- 반환: {mine_done, cards: [{id, likes}] | null}
create function public.item_tally(p_item_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid    uuid := (select auth.uid());
  v_req    uuid;
  v_total  integer;
  v_mine   smallint;
  v_cards  jsonb;
begin
  if v_uid is null then
    raise exception '로그인이 필요합니다.' using errcode = '28000';
  end if;
  select request_id into v_req from public.outing_items where id = p_item_id;
  if v_req is null or not private.is_request_member(v_req) then
    raise exception '볼 수 있는 항목이 아닙니다.' using errcode = 'P0002';
  end if;

  select count(*) into v_total from public.item_cards where item_id = p_item_id;
  select reacted into v_mine from public.item_voters where item_id = p_item_id and user_id = v_uid;

  if v_mine is null or v_mine < v_total then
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
create function public.confirm_outing_item(p_item_id uuid, p_card_id uuid)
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
  if v_item.status <> 'reacting' then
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
  set name = v_card.name, address = v_card.address, lat = v_card.lat, lng = v_card.lng, url = v_card.url, status = 'confirmed'
  where id = p_item_id;
end;
$$;

-- 투표 중인 항목을 취소한다(카드와 반응도 함께 지워진다). 만든 사람만.
create function public.cancel_outing_item(p_request_id uuid)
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
  delete from public.outing_items where request_id = p_request_id and status = 'reacting';
  if not found then
    raise exception '투표 중인 항목이 없어요.' using errcode = 'P0001';
  end if;
end;
$$;

-- 마지막 확정 항목을 뺀다(첫 장소는 뺄 수 없다). 투표 중인 항목이 있으면 먼저 그것을 정하거나 취소해야 한다.
create or replace function public.remove_outing_item(p_request_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid  uuid := (select auth.uid());
  v_req  public.outing_requests%rowtype;
  v_last integer;
begin
  if v_uid is null then
    raise exception '로그인이 필요합니다.' using errcode = '28000';
  end if;
  select * into v_req from public.outing_requests where id = p_request_id for update;
  if not found or v_req.created_by <> v_uid then
    raise exception '항목을 뺄 수 있는 사람이 아닙니다.' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.outing_items where request_id = p_request_id and status <> 'confirmed') then
    raise exception '투표 중인 항목을 먼저 정하거나 취소해 주세요.' using errcode = 'P0001';
  end if;
  select max(position) into v_last from public.outing_items where request_id = p_request_id;
  if v_last is null or v_last <= 1 then
    raise exception '뺄 항목이 없어요. 첫 장소는 바꾸기로 다시 정해 주세요.' using errcode = 'P0001';
  end if;
  delete from public.outing_items where request_id = p_request_id and position = v_last;
end;
$$;

revoke all on function public.open_outing_item(uuid, text, jsonb), public.react_card(uuid, text), public.item_tally(uuid),
  public.confirm_outing_item(uuid, uuid), public.cancel_outing_item(uuid), public.remove_outing_item(uuid) from public, anon;
grant execute on function public.open_outing_item(uuid, text, jsonb), public.react_card(uuid, text), public.item_tally(uuid),
  public.confirm_outing_item(uuid, uuid), public.cancel_outing_item(uuid), public.remove_outing_item(uuid) to authenticated;
