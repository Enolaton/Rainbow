-- 그룹 나가기와 회원 탈퇴.
-- 나가는 사람이 그룹장이면 먼저 가장 오래된 다른 멤버에게 그룹장과 그가 만든 나들이 요청을 넘긴다(다른 멤버의 데이터가 같이 지워지지 않게).
-- 다른 멤버가 없으면 그룹은 함께 사라진다.

-- 그룹장·요청 인계. 나가는 사람이 마지막 멤버면 아무것도 하지 않는다.
create function private.hand_over_group(p_group_id uuid, p_uid uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_next uuid;
begin
  select user_id into v_next
  from public.group_members
  where group_id = p_group_id and user_id <> p_uid
  order by joined_at, user_id
  limit 1;

  if v_next is null then
    return;
  end if;

  if exists (select 1 from public.groups where id = p_group_id and owner_id = p_uid) then
    update public.groups set owner_id = v_next where id = p_group_id;
    update public.group_members set role = 'owner' where group_id = p_group_id and user_id = v_next;
  end if;
  update public.outing_requests set created_by = v_next where group_id = p_group_id and created_by = p_uid;
end;
$$;

revoke execute on function private.hand_over_group(uuid, uuid) from public, anon, authenticated;

-- 그룹 나가기. 아직 확정되지 않은 나들이에서는 내 조건·참여도 함께 빠진다.
create function public.leave_group(p_group_id uuid)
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
  if not exists (select 1 from public.group_members where group_id = p_group_id and user_id = v_uid) then
    raise exception '이 그룹의 멤버가 아닙니다.' using errcode = 'P0002';
  end if;

  perform private.hand_over_group(p_group_id, v_uid);

  delete from public.request_inputs
  where user_id = v_uid
    and request_id in (select id from public.outing_requests where group_id = p_group_id and status <> 'confirmed');
  delete from public.request_participants
  where user_id = v_uid
    and request_id in (select id from public.outing_requests where group_id = p_group_id and status <> 'confirmed');

  delete from public.group_members where group_id = p_group_id and user_id = v_uid;

  -- 마지막 멤버였다면 그룹을 지운다(나들이·추천·일정은 함께 지워진다).
  if not exists (select 1 from public.group_members where group_id = p_group_id) then
    delete from public.groups where id = p_group_id;
  end if;
end;
$$;

-- 회원 탈퇴 준비: 내가 속한 모든 그룹에서 인계한다. auth 사용자 삭제는 서버(service role)가 이어서 한다.
-- 사용자가 직접 부를 수 없고 서버에서만 부른다.
create function public.prepare_account_deletion(p_uid uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_group uuid;
begin
  for v_group in select group_id from public.group_members where user_id = p_uid loop
    perform private.hand_over_group(v_group, p_uid);
  end loop;
end;
$$;

revoke execute on function public.leave_group(uuid)              from public, anon;
revoke execute on function public.prepare_account_deletion(uuid) from public, anon, authenticated;
grant  execute on function public.leave_group(uuid)              to authenticated;
grant  execute on function public.prepare_account_deletion(uuid) to service_role;
