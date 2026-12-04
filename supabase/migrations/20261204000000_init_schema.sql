-- 무지개(Rainbow) 초기 스키마
--
-- 구성
--   1. 공공데이터 수집: places, snapshots, latest_snapshots(view), events
--   2. 서비스: profiles, groups, group_members, outing_requests,
--      request_participants, request_inputs, recommendations, votes
--   3. RLS 정책, 헬퍼 함수(private 스키마), RPC(join_group 등)
--
-- 쓰기 권한 원칙
--   - places / snapshots / events / recommendations 의 쓰기는 service role(서버)만 한다.
--     (클라이언트용 insert·update·delete 정책이 없으면 RLS가 모두 막는다.)
--   - 다른 사람의 위치·집 정보는 SELECT 정책으로 열지 않는다. 필요한 정보는 RPC로만 준다.

-- =====================================================================
-- 0. 공통
-- =====================================================================

create schema if not exists private;
grant usage on schema private to authenticated;

create function private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- =====================================================================
-- 1. 공공데이터 수집
-- =====================================================================

-- 서울시 실시간 도시데이터 주요 121곳 (장소 목록.xlsx 로 시드)
create table public.places (
  id        integer generated always as identity primary key,
  area_cd   text not null unique,            -- 예: POI009
  area_nm   text not null unique,            -- 예: 광화문·덕수궁
  category  text,                            -- 목록 파일의 장소 분류
  district  text,                            -- 자치구
  lat       double precision,                -- 영역 중심 좌표 (영역.zip 으로 채움)
  lng       double precision,
  tags      text[] not null default '{}',    -- 수동 태그: '실내많음','야경','공원' 등
  created_at timestamptz not null default now()
);

-- citydata 수집 스냅샷. 장소 1곳 1회 호출 = 1행.
-- 응답 XML 은 장소당 약 200KB(도로·주차장·지하철 포함)라 통째로 저장하지 않는다.
-- raw 에는 추천에 쓰는 블록(인구·날씨·상권)만 남기고, 수집 주기가 짧으므로 보존 기간을 둔다.
create table public.snapshots (
  id            bigint generated always as identity primary key,
  place_id      integer not null references public.places(id) on delete cascade,
  collected_at  timestamptz not null default now(),

  -- 혼잡도 (LIVE_PPLTN_STTS)
  congest_lvl     text,                      -- 여유 / 보통 / 약간 붐빔 / 붐빔
  congest_msg     text,
  ppltn_min       integer,
  ppltn_max       integer,
  ppltn_age_rate  jsonb,                     -- {"10":..,"20":..,...,"70":..} 연령대 인구 비율(%)
  male_rate       numeric,
  female_rate     numeric,
  congest_fcst    jsonb,                     -- FCST_PPLTN: 향후 12시간 예측 [{time,lvl,min,max}]
  ppltn_at        timestamptz,               -- PPLTN_TIME

  -- 날씨 (WEATHER_STTS)
  temp            numeric,
  humidity        numeric,
  precipitation   numeric,
  precpt_type     text,                      -- 없음 / 비 / 눈 / 비눈 ...
  pcp_msg         text,
  pm25            numeric,
  pm10            numeric,
  air_idx         text,                      -- 통합대기환경등급
  uv_index_lvl    text,
  sunset          text,
  weather_alerts  jsonb,                     -- NEWS_LIST: 기상특보 목록
  fcst24          jsonb,                     -- FCST24HOURS: 시간대별 기온·강수확률
  weather_at      timestamptz,

  -- 상권·결제 (LIVE_CMRCL_STTS, 신한카드 내국인 기준)
  cmrcl_lvl           text,
  pay_cnt             integer,
  pay_amt_min         bigint,
  pay_amt_max         bigint,
  cmrcl_age_rate      jsonb,                 -- {"10":..,"20":..,...,"60":..} 연령대 소비 비율(%)
  cmrcl_male_rate     numeric,
  cmrcl_female_rate   numeric,
  cmrcl_by_category   jsonb,                 -- 업종 대·중분류별 결제 현황
  cmrcl_at            timestamptz,

  raw jsonb,                                 -- 필드명 변경 대비: 위 3개 블록 원본만

  unique (place_id, collected_at)
);

create index snapshots_place_collected_idx on public.snapshots (place_id, collected_at desc);
create index snapshots_collected_idx on public.snapshots (collected_at);

-- 장소별 최신 스냅샷. RLS 는 호출자 기준으로 적용한다.
create view public.latest_snapshots
with (security_invoker = true) as
select distinct on (place_id) *
from public.snapshots
order by place_id, collected_at desc;

-- 행사 통합 (서울시 문화행사, KOPIS, TourAPI, 운영자 수동 등록, 사용자 제보)
create table public.events (
  id              bigint generated always as identity primary key,
  source          text not null check (source in ('seoul_culture','kopis','tourapi','manual','user_report')),
  source_id       text,                      -- 원본 ID (중복 방지). 수동 등록은 비워도 됨
  title           text not null,
  category        text,                      -- 전시 / 공연 / 축제 / 팝업 ...
  venue           text,
  start_date      date not null,
  end_date        date not null,
  time_text       text,
  lat             double precision,
  lng             double precision,
  is_free         boolean,
  price_text      text,
  target_audience text,                      -- 이용대상 (가족·전체관람 필터용)
  url             text,
  image_url       text,
  area_cd         text references public.places(area_cd) on delete set null,
  is_published    boolean not null default true,  -- 사용자 제보 승인 대기 등에 사용
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  check (end_date >= start_date),
  unique (source, source_id)
);

create index events_period_idx on public.events (start_date, end_date);
create index events_area_idx on public.events (area_cd);

create trigger events_set_updated_at
  before update on public.events
  for each row execute function private.set_updated_at();

-- =====================================================================
-- 2. 서비스
-- =====================================================================

create table public.profiles (
  id           uuid primary key references auth.users(id) on delete cascade,
  nickname     text not null check (char_length(nickname) between 1 and 20),
  birth_year   integer not null check (birth_year >= 1900),
  gender       text check (gender in ('female','male','other')),   -- 선택 입력, null = 선택 안 함
  home_dong    text,                         -- 행정동만 저장 (상세주소 저장 안 함)
  home_lat     numeric(6,3),                 -- 소수점 3자리(약 100m)로 반올림한 좌표
  home_lng     numeric(7,3),
  work_dong    text,
  work_lat     numeric(6,3),
  work_lng     numeric(7,3),
  budget_band  smallint check (budget_band between 1 and 4),
  transport    text check (transport in ('transit','car','walk')),
  likes        text[] not null default '{}',
  dislikes     text[] not null default '{}',
  consent_at   timestamptz not null,         -- 개인정보 수집·이용 동의 시각
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function private.set_updated_at();

-- 만 14세 미만 가입 차단. 생일 없이 출생연도만 받으므로 확실히 만 14세 이상인 연도만 허용한다.
create function private.check_profile_age()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.birth_year > extract(year from now())::integer - 15 then
    raise exception '만 14세 이상만 가입할 수 있습니다.' using errcode = '22023';
  end if;
  return new;
end;
$$;

create trigger profiles_check_age
  before insert or update of birth_year on public.profiles
  for each row execute function private.check_profile_age();

create table public.groups (
  id           uuid primary key default gen_random_uuid(),
  name         text not null check (char_length(name) between 1 and 30),
  type         text not null check (type in ('solo','couple','friends','family')),
  owner_id     uuid not null references public.profiles(id) on delete cascade,
  invite_code  text not null unique
               default upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)),
  max_members  smallint not null default 8 check (max_members between 1 and 8),
  created_at   timestamptz not null default now()
);

create index groups_owner_idx on public.groups (owner_id);

create table public.group_members (
  group_id   uuid not null references public.groups(id) on delete cascade,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  role       text not null default 'member' check (role in ('owner','member')),
  joined_at  timestamptz not null default now(),
  primary key (group_id, user_id)
);

create index group_members_user_idx on public.group_members (user_id);

-- 그룹을 만든 사람은 자동으로 owner 멤버가 된다.
create function private.add_owner_as_member()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.group_members (group_id, user_id, role)
  values (new.id, new.owner_id, 'owner');
  return new;
end;
$$;

create trigger groups_add_owner
  after insert on public.groups
  for each row execute function private.add_owner_as_member();

-- 나들이 요청 1건 = 이번에 가는 일정 1건
create table public.outing_requests (
  id           uuid primary key default gen_random_uuid(),
  group_id     uuid not null references public.groups(id) on delete cascade,
  created_by   uuid not null references public.profiles(id) on delete cascade,
  target_date  date not null,
  guest_count  smallint not null default 0 check (guest_count between 0 and 8),  -- 비회원 동행 인원
  status       text not null default 'collecting'
               check (status in ('collecting','recommended','confirmed')),
  created_at   timestamptz not null default now()
);

create index outing_requests_group_idx on public.outing_requests (group_id, created_at desc);

-- 이번에 가는 사람과 입력 완료 여부. 그룹원 모두에게 보인다(Realtime 으로 상대 진행 상황 표시).
create table public.request_participants (
  request_id    uuid not null references public.outing_requests(id) on delete cascade,
  user_id       uuid not null references public.profiles(id) on delete cascade,
  submitted_at  timestamptz,                 -- 조건 입력을 마친 시각
  primary key (request_id, user_id)
);

-- 각자의 그날 조건. 출발지는 민감하므로 본인에게만 보이고, 추천 계산은 서버(service role)가 한다.
create table public.request_inputs (
  request_id      uuid not null references public.outing_requests(id) on delete cascade,
  user_id         uuid not null references public.profiles(id) on delete cascade,
  start_lat       numeric(6,3),
  start_lng       numeric(7,3),
  available_from  time,
  available_to    time,
  mood            text,
  budget_band     smallint check (budget_band between 1 and 4),
  updated_at      timestamptz not null default now(),
  primary key (request_id, user_id)
);

create trigger request_inputs_set_updated_at
  before update on public.request_inputs
  for each row execute function private.set_updated_at();

-- 추천 결과. 공유 링크(/r/[id])는 RPC get_shared_recommendation 으로 result 만 보여준다.
-- input 에는 개인 조건이 들어갈 수 있으니 공유 대상이 아니다.
create table public.recommendations (
  id          uuid primary key default gen_random_uuid(),
  request_id  uuid not null references public.outing_requests(id) on delete cascade,
  input       jsonb not null,
  result      jsonb not null,
  created_at  timestamptz not null default now()
);

create index recommendations_request_idx on public.recommendations (request_id, created_at desc);

create table public.votes (
  recommendation_id  uuid not null references public.recommendations(id) on delete cascade,
  user_id            uuid not null references public.profiles(id) on delete cascade,
  choice             smallint check (choice between 1 and 3),          -- 추천 순번
  rating             smallint check (rating in (-1, 1)),               -- 다녀온 뒤 평가
  voted_at           timestamptz not null default now(),
  primary key (recommendation_id, user_id)
);

-- =====================================================================
-- 3. RLS 헬퍼 (private 스키마: API 로 노출되지 않음)
-- =====================================================================
-- RLS 정책 안에서 같은 테이블을 다시 조회하면 정책이 재귀하므로 security definer 로 우회한다.

create function private.is_group_member(p_group_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.group_members
    where group_id = p_group_id and user_id = (select auth.uid())
  );
$$;

create function private.is_group_owner(p_group_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.groups
    where id = p_group_id and owner_id = (select auth.uid())
  );
$$;

create function private.is_request_member(p_request_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.outing_requests r
    join public.group_members m on m.group_id = r.group_id
    where r.id = p_request_id and m.user_id = (select auth.uid())
  );
$$;

create function private.is_recommendation_member(p_recommendation_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.recommendations rec
    join public.outing_requests r on r.id = rec.request_id
    join public.group_members m on m.group_id = r.group_id
    where rec.id = p_recommendation_id and m.user_id = (select auth.uid())
  );
$$;

revoke execute on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated;

-- =====================================================================
-- 4. RLS 정책
-- =====================================================================

alter table public.places               enable row level security;
alter table public.snapshots            enable row level security;
alter table public.events               enable row level security;
alter table public.profiles             enable row level security;
alter table public.groups               enable row level security;
alter table public.group_members        enable row level security;
alter table public.outing_requests      enable row level security;
alter table public.request_participants enable row level security;
alter table public.request_inputs       enable row level security;
alter table public.recommendations      enable row level security;
alter table public.votes                enable row level security;

-- 공공데이터: 누구나 읽기만 가능. 쓰기는 service role 만.
create policy places_read    on public.places    for select to anon, authenticated using (true);
create policy snapshots_read on public.snapshots for select to anon, authenticated using (true);
create policy events_read    on public.events    for select to anon, authenticated using (is_published);

revoke insert, update, delete on public.places, public.snapshots, public.events from anon, authenticated;

-- profiles: 본인만. 다른 멤버에게는 group_members_public() 으로 닉네임·연령대·취향만 보인다.
create policy profiles_select_own on public.profiles for select to authenticated
  using ((select auth.uid()) = id);
create policy profiles_insert_own on public.profiles for insert to authenticated
  with check ((select auth.uid()) = id);
create policy profiles_update_own on public.profiles for update to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

-- groups: 멤버만 조회, 만든 사람만 수정·삭제. (owner_id 조건은 insert ... returning 대비)
create policy groups_select on public.groups for select to authenticated
  using (owner_id = (select auth.uid()) or private.is_group_member(id));
create policy groups_insert on public.groups for insert to authenticated
  with check (owner_id = (select auth.uid()));
create policy groups_update on public.groups for update to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));
create policy groups_delete on public.groups for delete to authenticated
  using (owner_id = (select auth.uid()));

-- group_members: 가입은 join_group() 으로만. 직접 insert·update 정책 없음.
-- 나가기(본인) 또는 owner 가 내보내기. owner 본인 행은 삭제 불가(그룹 삭제로 처리).
create policy group_members_select on public.group_members for select to authenticated
  using (private.is_group_member(group_id));
create policy group_members_delete on public.group_members for delete to authenticated
  using (role <> 'owner' and (user_id = (select auth.uid()) or private.is_group_owner(group_id)));

-- outing_requests
create policy outing_requests_select on public.outing_requests for select to authenticated
  using (private.is_group_member(group_id));
create policy outing_requests_insert on public.outing_requests for insert to authenticated
  with check (created_by = (select auth.uid()) and private.is_group_member(group_id));
create policy outing_requests_update on public.outing_requests for update to authenticated
  using (created_by = (select auth.uid()) or private.is_group_owner(group_id))
  with check (private.is_group_member(group_id));
create policy outing_requests_delete on public.outing_requests for delete to authenticated
  using (created_by = (select auth.uid()) or private.is_group_owner(group_id));

-- request_participants: 그룹원 모두 조회, 본인 행만 쓰기
create policy participants_select on public.request_participants for select to authenticated
  using (private.is_request_member(request_id));
create policy participants_insert on public.request_participants for insert to authenticated
  with check (user_id = (select auth.uid()) and private.is_request_member(request_id));
create policy participants_update on public.request_participants for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and private.is_request_member(request_id));
create policy participants_delete on public.request_participants for delete to authenticated
  using (user_id = (select auth.uid()));

-- request_inputs: 본인 행만 (다른 멤버의 출발지는 보이지 않는다)
create policy inputs_select on public.request_inputs for select to authenticated
  using (user_id = (select auth.uid()));
create policy inputs_insert on public.request_inputs for insert to authenticated
  with check (user_id = (select auth.uid()) and private.is_request_member(request_id));
create policy inputs_update on public.request_inputs for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and private.is_request_member(request_id));
create policy inputs_delete on public.request_inputs for delete to authenticated
  using (user_id = (select auth.uid()));

-- recommendations: 그룹원 조회만. 쓰기는 service role(/api/recommend) 만.
create policy recommendations_select on public.recommendations for select to authenticated
  using (private.is_request_member(request_id));

revoke insert, update, delete on public.recommendations from anon, authenticated;

-- votes
create policy votes_select on public.votes for select to authenticated
  using (private.is_recommendation_member(recommendation_id));
create policy votes_insert on public.votes for insert to authenticated
  with check (user_id = (select auth.uid()) and private.is_recommendation_member(recommendation_id));
create policy votes_update on public.votes for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and private.is_recommendation_member(recommendation_id));
create policy votes_delete on public.votes for delete to authenticated
  using (user_id = (select auth.uid()));

-- =====================================================================
-- 5. RPC (public 스키마, authenticated 에만 실행 허용)
-- =====================================================================

-- 초대 코드로 그룹 참여. 코드 확인과 정원 검사를 한 트랜잭션에서 처리한다.
create function public.join_group(p_code text)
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
    return v_group.id;                        -- 이미 멤버
  end if;

  select count(*) into v_count from public.group_members where group_id = v_group.id;
  if v_count >= v_group.max_members then
    raise exception '그룹 정원이 가득 찼습니다.' using errcode = 'P0001';
  end if;

  insert into public.group_members (group_id, user_id, role) values (v_group.id, v_uid, 'member');
  return v_group.id;
end;
$$;

-- 그룹원에게 공개되는 프로필: 닉네임, 연령대, 취향 태그만. 집·회사 위치와 성별은 주지 않는다.
create function public.group_members_public(p_group_id uuid)
returns table (user_id uuid, nickname text, age_band integer, likes text[], dislikes text[], role text)
language sql
stable
security definer
set search_path = ''
as $$
  select m.user_id,
         p.nickname,
         ((extract(year from now())::integer - p.birth_year) / 10) * 10,
         p.likes,
         p.dislikes,
         m.role
  from public.group_members m
  join public.profiles p on p.id = m.user_id
  where m.group_id = p_group_id
    and private.is_group_member(p_group_id)   -- 멤버가 아니면 빈 결과
  order by m.joined_at;
$$;

-- 공유 링크(/r/[id])용. 로그인 없이 추천 결과(result)만 반환하며 개인 조건(input)은 주지 않는다.
-- result 에는 개인 위치·프로필을 넣지 않는다.
create function public.get_shared_recommendation(p_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select result from public.recommendations where id = p_id;
$$;

revoke execute on function public.join_group(text)               from public, anon;
revoke execute on function public.group_members_public(uuid)     from public, anon;
revoke execute on function public.get_shared_recommendation(uuid) from public;
grant  execute on function public.join_group(text)               to authenticated;
grant  execute on function public.group_members_public(uuid)     to authenticated;
grant  execute on function public.get_shared_recommendation(uuid) to anon, authenticated;

-- =====================================================================
-- 6. Realtime (상대의 입력 진행 상황·투표를 실시간 반영)
-- =====================================================================

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table
      public.request_participants, public.outing_requests, public.votes;
  end if;
end;
$$;
