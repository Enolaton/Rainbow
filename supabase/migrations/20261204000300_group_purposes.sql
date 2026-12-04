-- 그룹 목적을 [혼자, 가족, 친구, 데이트] 로 바꾼다. (소개팅·직장 모임은 제외)
-- 기존 'couple' 은 'date' 로 옮긴다. 'friends', 'family', 'solo' 는 그대로 쓴다.

alter table public.groups drop constraint groups_type_check;

update public.groups set type = 'date' where type = 'couple';

alter table public.groups
  add constraint groups_type_check check (type in ('solo', 'family', 'friends', 'date'));

-- 혼자 그룹은 정원 1명, 그 밖의 그룹은 최대 8명(기본값)이다.
-- 정원은 클라이언트가 정하지 못하게 DB 에서도 맞춘다.
alter table public.groups
  add constraint groups_solo_size_check check (type <> 'solo' or max_members = 1);
