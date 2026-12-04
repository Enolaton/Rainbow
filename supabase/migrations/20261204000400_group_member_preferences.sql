-- 그룹마다 취향을 따로 정할 수 있게 한다.
-- group_members.likes / dislikes 가 null 이면 "저장된 내 성향(profiles)을 쓴다"는 뜻이고,
-- 값이 있으면 이 그룹에서만 그 값을 쓴다(새로 체크한 경우).

alter table public.group_members
  add column likes    text[],
  add column dislikes text[],
  add constraint group_members_prefs_pair_check
    check ((likes is null) = (dislikes is null)),
  add constraint group_members_prefs_disjoint_check
    check (likes is null or not (likes && dislikes));

-- 참여 시 취향 선택을 함께 받는다. 둘 다 null 이면 저장된 성향을 쓴다.
drop function public.join_group(text);

create function public.join_group(p_code text, p_likes text[] default null, p_dislikes text[] default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid   uuid := (select auth.uid());
  v_group public.groups%rowtype;
  v_count integer;
begin
  if v_uid is null then
    raise exception '로그인이 필요합니다.' using errcode = '28000';
  end if;
  if not exists (select 1 from public.profiles where id = v_uid) then
    raise exception '온보딩(프로필 등록)을 먼저 완료해 주세요.' using errcode = 'P0001';
  end if;
  if (p_likes is null) <> (p_dislikes is null) or (p_likes is not null and p_likes && p_dislikes) then
    raise exception '취향 선택이 올바르지 않습니다.' using errcode = 'P0001';
  end if;

  select * into v_group
  from public.groups
  where invite_code = upper(btrim(p_code))
  for update;                                 -- 동시 참여로 정원이 넘지 않도록 잠금

  if not found then
    raise exception '초대 코드가 올바르지 않습니다.' using errcode = 'P0002';
  end if;
  if v_group.type = 'solo' then
    raise exception '혼자 그룹에는 참여할 수 없습니다.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.group_members where group_id = v_group.id and user_id = v_uid) then
    return v_group.id;                        -- 이미 멤버: 취향은 바꾸지 않는다
  end if;

  select count(*) into v_count from public.group_members where group_id = v_group.id;
  if v_count >= v_group.max_members then
    raise exception '그룹 정원이 가득 찼습니다.' using errcode = 'P0001';
  end if;

  insert into public.group_members (group_id, user_id, role, likes, dislikes)
  values (v_group.id, v_uid, 'member', p_likes, p_dislikes);
  return v_group.id;
end;
$$;

-- 내 취향을 이 그룹에서만 바꾼다. 둘 다 null 이면 저장된 성향으로 되돌린다.
create function public.set_member_preferences(p_group_id uuid, p_likes text[], p_dislikes text[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    raise exception '로그인이 필요합니다.' using errcode = '28000';
  end if;
  if (p_likes is null) <> (p_dislikes is null) or (p_likes is not null and p_likes && p_dislikes) then
    raise exception '취향 선택이 올바르지 않습니다.' using errcode = 'P0001';
  end if;

  update public.group_members
  set likes = p_likes, dislikes = p_dislikes
  where group_id = p_group_id and user_id = v_uid;

  if not found then
    raise exception '이 그룹의 멤버가 아닙니다.' using errcode = 'P0002';
  end if;
end;
$$;

-- 그룹원에게 보이는 취향은 그룹별 값이 있으면 그것을, 없으면 저장된 성향을 쓴다.
create or replace function public.group_members_public(p_group_id uuid)
returns table (user_id uuid, nickname text, age_band integer, likes text[], dislikes text[], role text)
language sql
stable
security definer
set search_path = ''
as $$
  select m.user_id,
         p.nickname,
         ((extract(year from now())::integer - p.birth_year) / 10) * 10,
         coalesce(m.likes, p.likes),
         coalesce(m.dislikes, p.dislikes),
         m.role
  from public.group_members m
  join public.profiles p on p.id = m.user_id
  where m.group_id = p_group_id
    and private.is_group_member(p_group_id)   -- 멤버가 아니면 빈 결과
  order by m.joined_at;
$$;

revoke execute on function public.join_group(text, text[], text[])             from public, anon;
revoke execute on function public.set_member_preferences(uuid, text[], text[]) from public, anon;
grant  execute on function public.join_group(text, text[], text[])             to authenticated;
grant  execute on function public.set_member_preferences(uuid, text[], text[]) to authenticated;
