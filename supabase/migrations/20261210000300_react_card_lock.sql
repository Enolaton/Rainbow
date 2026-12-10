-- 카드 반응을 동시에 여러 장 저장해도 반응 수가 틀리지 않게 한다.
--
-- react_card 는 반응을 저장한 뒤 "내가 반응한 카드 수"를 세어 item_voters.reacted 에 넣는다.
-- 같은 사람의 반응이 동시에 들어오면(브라우저에서 카드 10장을 바로 누르는 경우) 서로의 반응이 보이지 않는
-- 채로 세어서 실제보다 적은 값이 남을 수 있다. 그러면 모두 반응했는데도 좋아요 수가 열리지 않는다.
-- 사람과 항목 단위로 잠금을 잡아 같은 사람의 저장을 한 줄로 세운다. 다른 사람끼리는 서로 기다리지 않는다.
--
-- 함수 본문은 20261210000200 과 같고 잠금 한 줄만 더했다. create or replace 는 권한(grant)을 그대로 둔다.

create or replace function public.react_card(p_card_id uuid, p_reaction text)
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

  -- 같은 사람·같은 항목의 저장을 한 줄로 세운다(트랜잭션이 끝나면 풀린다).
  perform pg_advisory_xact_lock(hashtextextended(v_item::text || ':' || v_uid::text, 0));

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
