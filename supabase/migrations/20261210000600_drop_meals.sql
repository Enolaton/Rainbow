-- 정리 2/2: 옛 create_outing_request(meals 인자 있는 것)와 outing_requests.meals 컬럼을 지운다.
--  - 운영 앱(main)은 20261210000500 의 meals 없는 함수를 부른다(2026-12-10 운영에서 확인).
--  - meals 를 읽거나 쓰는 다른 함수·화면은 없다(전체 마이그레이션과 앱 검색으로 확인).
drop function if exists public.create_outing_request(uuid, date, integer, text[], text[], uuid[], integer, integer);

alter table public.outing_requests drop column if exists meals;
