-- 출처가 다른 같은 행사를 하나만 보이게 한다.
-- 서울시 문화행사와 KOPIS, 서울시와 TourAPI 가 같은 행사를 각자 올리는 경우가 있다(마포아트센터, 서울라이트 등).
-- 원본은 지우지 않고 duplicate_of 에 대표 행사의 id 를 적어 두며, 공개 조회(RLS)는 duplicate_of 가 비어 있는 행사만 보여 준다.
--
-- 같은 행사로 보는 조건 (서로 출처가 다르고 아래를 모두 만족)
--   1. 기간이 하루라도 겹친다
--   2. 장소가 500m 안이다(좌표가 둘 다 있어야 한다)
--   3. 제목에서 글자·숫자만 남겼을 때 한쪽이 다른 쪽에 들어 있다(짧은 쪽이 6자 이상)
--      예) "[마포문화재단] 3번째 안착한 청소년극 페스티벌 〈더 체리〉" 와 "3번째 안착한 청소년극 페스티벌, 더 체리"
-- 대표 행사 우선순위: manual > kopis > seoul_culture > tourapi (같으면 id 가 작은 쪽).
-- 규칙에 맞는 대표가 여럿이면 가장 우선인 하나를 고른다. 스케줄은 supabase/cron/events.sql 에서 건다.

alter table public.events add column if not exists duplicate_of bigint references public.events(id) on delete set null;
create index if not exists events_duplicate_of_idx on public.events (duplicate_of);

drop policy if exists events_read on public.events;
create policy events_read on public.events for select to anon, authenticated
  using (is_published and duplicate_of is null);

create or replace function private.dedupe_events()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  changed integer;
begin
  with n as (
    select id, source, lat, lng, start_date, end_date,
           regexp_replace(lower(title), '[^0-9a-z가-힣]', '', 'g') as nt,
           case source when 'manual' then 0 when 'kopis' then 1 when 'seoul_culture' then 2 when 'tourapi' then 3 else 4 end as rnk
      from public.events
     where lat is not null and lng is not null
  ),
  best as (
    select distinct on (b.id) b.id, a.id as target
      from n b
      join n a
        on a.source <> b.source
       and (a.rnk, a.id) < (b.rnk, b.id)
       and a.start_date <= b.end_date and b.start_date <= a.end_date
       and sqrt(power((a.lat - b.lat) * 111000, 2) + power((a.lng - b.lng) * 88000, 2)) <= 500
       and ((length(a.nt) >= 6 and position(a.nt in b.nt) > 0)
         or (length(b.nt) >= 6 and position(b.nt in a.nt) > 0))
     order by b.id, a.rnk, a.id
  )
  update public.events e
     set duplicate_of = best.target
    from public.events e2
    left join best on best.id = e2.id
   where e.id = e2.id
     and e.duplicate_of is distinct from best.target;
  get diagnostics changed = row_count;
  return changed;
end;
$$;

revoke all on function private.dedupe_events() from public, anon, authenticated;
