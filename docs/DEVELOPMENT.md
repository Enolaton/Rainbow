# 무지개 개발 문서

> 서비스 소개와 사용법은 [README](../README.md)에 있습니다. 이 문서는 개발·운영용입니다. 아래 명령은 저장소 루트에서 실행합니다.

서로 다른 성향의 사람들이 모여 하나의 그룹을 이루고, 서울시 실시간 공공데이터(날씨·혼잡도·카드 결제)를 근거로 오늘 갈 곳을 추천받는 서비스.

기획안: https://claude.ai/artifact/FbrSxA8Vvuw6xRo5UFxRAr

## citydata 검증 스크립트

서울시 실시간 도시데이터 API가 장소별로 혼잡도·날씨·결제·문화행사 필드를 실제로 채워 주는지 확인한다. Node.js 18 이상, 추가 패키지 없음.

```powershell
Copy-Item .env.example .env   # 그다음 .env 에 SEOUL_API_KEY 입력
node scripts/check-citydata.mjs                          # 기본 장소 4곳
node scripts/check-citydata.mjs 강남역 "홍대 관광특구"       # 장소 지정 (장소명 또는 POI 코드)
node scripts/check-citydata.mjs --sample                 # 키 발급 전 동작 확인 (항상 같은 예시 장소가 옴)
```

- 원본 XML: `data/raw/citydata/` (커밋 제외)
- 요약표: `data/citydata-check.md`

## 웹 앱 (Next.js)

Next.js(App Router) + TypeScript + Tailwind, 배포는 Vercel, 백엔드는 Supabase.

```powershell
npm install
Copy-Item .env.example .env.local   # 그다음 .env.local 에 Supabase 값, SUPABASE_SERVICE_ROLE_KEY(추천 계산용), KAKAO_REST_API_KEY 입력
npm run dev                         # http://localhost:3000
```

- `src/lib/supabase/client.ts`: 브라우저용 Supabase 클라이언트
- `src/lib/supabase/server.ts`: 서버 컴포넌트·Route Handler용 Supabase 클라이언트

브랜치 구조: `main` ← `dev` ← `feature/*`. 기능 브랜치의 PR은 `dev`를 대상으로 연다.

## 데이터베이스 (Supabase)

스키마는 `supabase/migrations/` 의 SQL 로 관리한다. 새 Supabase 프로젝트의 SQL Editor 에 순서대로 실행하거나, Supabase CLI 를 쓰면 `supabase db push` 로 적용한다.

| 구분 | 테이블 |
| --- | --- |
| 공공데이터 수집 (쓰기는 service role 만) | `places`, `snapshots`, `latest_snapshots`(view), `events` |
| 서비스 | `profiles`, `groups`, `group_members`, `outing_requests`, `request_participants`, `request_inputs`, `recommendations`, `votes` |

- 그룹 참여는 `join_group(code, likes, dislikes)` RPC 로만 한다(정원 검사 포함). 취향 두 값이 null 이면 저장된 성향을, 값이 있으면 이 그룹에서만 쓸 성향을 쓴다. 그룹별 성향은 `set_member_preferences(group_id, likes, dislikes)` 로 바꾼다.
- 그룹원에게는 `group_members_public(group_id)` 로 닉네임·연령대·취향(그룹별 성향이 있으면 그것)만 보인다.
- 그룹 목적은 `solo`(정원 1명), `family`, `friends`, `date` 네 가지다.
- 출발지(`request_inputs`)는 본인에게만 보인다. 추천 계산은 서버(service role)에서 한다.
- 공유 링크는 `get_shared_recommendation(id)` 로 추천 결과(`result`)만 공개한다.
- 투표는 `cast_vote`, 다녀온 뒤 평가(좋았어요 1 / 별로예요 -1)는 `rate_outing(recommendation_id, rating)` 로만 쓴다. 평가는 참여자가, 일정이 확정된 요청에서, 나들이 날짜(서울 기준)가 된 뒤에만 할 수 있고 바꿀 수 있다. `votes` 의 직접 insert·update 권한은 거뒀다. 평가는 저장만 하고 추천 점수에는 아직 반영하지 않는다.
- 마이그레이션은 파일명 순서대로 적용한다(`supabase db push`). 목록은 `supabase/migrations/` 를 본다. 흐름: 스키마·시드(`…init_schema`, `…seed_places`) → 수집 보존(`…snapshot_retention`) → 그룹·성향(`…group_purposes`, `…group_member_preferences`) → 장소 영역(`…place_areas`) → 나들이 요청(`…outing_requests`, `…travel_tolerance`, `…request_redesign`, `…outing_items`) → 계정 관리(`…account_management`) → 행사 보존·중복 처리(`…events_retention`, `…events_dedupe`) → DB 정리(`…db_cleanup`) → 평가 저장(`…outing_rating`).
- `places` 시드(121곳)는 `supabase/migrations/20261204000100_seed_places.sql` 이다. 출처는 citydata 페이지의 「서울시 주요 121장소 목록.xlsx」. 자치구·좌표는 목록에 없어 「영역.zip」으로 별도 마이그레이션에서 채운다.
- 출발 지역 선택용 행정동 목록(`src/lib/data/dongs.json`, 약 3,560곳)은 `scripts/build-dongs.mjs` 가 만든다. 받는 파일(`ver20261001`)과 사용법은 스크립트 머리말에 있다. 경계 전체가 아니라 동마다 대표점(소수점 3자리)만 쓴다.
  - **출처 표시(CC BY 4.0, 공공누리 제1유형):** 본 데이터는 통계청 통계지리정보서비스(SGIS, https://sgis.kostat.go.kr)에서 공공누리 제1유형(출처표시)으로 개방한 행정동 경계를 vuski/admdongkor(https://github.com/vuski/admdongkor)가 가공해 CC BY 4.0(https://creativecommons.org/licenses/by/4.0/deed.ko)으로 배포한 것이며, 무지개는 여기서 동마다 대표 좌표만 추출해 사용했다. 같은 문구를 동네 선택 화면에도 둔다(`DONG_ATTRIBUTION`).
  - 원저장소는 일부 지역 경계가 실제와 다를 수 있고 경계가 중요한 용도는 이용자가 직접 확인하라고 안내한다. 우리는 경계가 아니라 대표점만 쓴다.

## 데이터 수집 (Edge Function)

`supabase/functions/collect-citydata/` 가 `places` 의 121곳을 돌며 citydata 를 호출하고, 혼잡도·날씨·결제 필드만 파싱해 `snapshots` 에 저장한다. 30분마다 pg_cron 이 호출하고, 3일이 지난 행은 매일 삭제한다.

| 파일 | 역할 |
| --- | --- |
| `parse.ts` | XML → `snapshots` 컬럼. 오류 코드는 `CityDataError` |
| `collector.ts` | 호출·재시도·저장. 응답의 `AREA_CD` 가 요청과 다르면 저장하지 않는다 |
| `index.ts` | Deno 진입점(인증, 환경 연결). 로직 없음 |

```powershell
npm test    # parse / collector 단위 테스트 (Node, 실제 응답을 줄인 fixture 사용)
```

배포 (Supabase CLI 필요):

```powershell
supabase functions deploy collect-citydata --no-verify-jwt
supabase secrets set SEOUL_API_KEY=<키> COLLECTOR_SECRET=<임의의 긴 문자열>
```

이후 `supabase/cron/collector.sql` 의 안내대로 SQL Editor 에서 스케줄을 건다. `--no-verify-jwt` 로 배포하므로 요청은 `x-collector-secret` 헤더로 인증한다. 수동 시험은 `?limit=3` 처럼 앞의 N곳만 수집할 수 있다.

> `index.ts` 는 Deno 에서만 실행되어 로컬에서 시험하지 못했다. 배포 후 `?limit=3` 으로 먼저 확인할 것.

## 행사 수집 (Edge Function)

`supabase/functions/collect-events/` 가 서울 열린데이터광장 「서울시 문화행사 정보」(`culturalEventInfo`, 공공누리 제1유형)를 하루 한 번 받아 아직 끝나지 않은 행사만 `events` 에 저장한다(`source = 'seoul_culture'`). 행사 번호(`cultcode`)로 중복을 막고, 좌표에서 1.5km 안에 있는 가장 가까운 주요 장소(121곳)의 `area_cd` 를 연결한다.

| 파일 | 역할 |
| --- | --- |
| `parse.ts` | JSON → `events` 행. 오류 코드는 `EventApiError` |
| `collector.ts` | 페이지 호출·필터·장소 연결·저장 |
| `index.ts` | Deno 진입점(인증, 환경 연결). 로직 없음 |

보존: 기간 7일 이하는 종료 1일 뒤, 8일 이상은 종료 7일 뒤에 지운다. 기간이 730일을 넘거나 종료일이 2년 이상 뒤인 상설 행사는 종료일을 믿지 않고, 외부 수집 행사는 14일 동안 수집되지 않으면(`last_seen_at`) 원본에서 사라진 것으로 보고 지운다(`private.purge_events()`).

배포와 스케줄은 `supabase/cron/events.sql` 의 안내를 따른다. 시크릿은 `collect-citydata` 와 같다. 콘서트(KOPIS)나 팝업은 이 API 에 거의 없어 별도 수집이 필요하다.

## 공연 수집 (KOPIS)

`supabase/functions/collect-kopis/` 가 KOPIS(공연예술통합전산망) 서울 공연(`signgucode=11`)을 앞으로 90일치 받아 `events` 에 저장한다(`source = 'kopis'`). 출처: (재)예술경영지원센터 공연예술통합전산망(www.kopis.or.kr). 서비스 화면에 출처를 표기해야 한다.

- 목록(`pblprfr`)에는 좌표·가격·시간이 없어, **처음 보는 공연만** 상세(`pblprfr/{id}`)와 공연장(`prfplc/{id}`) 좌표를 추가로 받는다. 이미 좌표까지 채운 공연은 제목·기간만 갱신한다.
- 장르는 서울시 문화행사의 분류와 맞춘다(대중음악 → 콘서트, 서양음악(클래식) → 클래식 등).
- **KOPIS 는 요청이 몰리면 HTTP 400 으로 거부한다.** 동시 8개에서 82%, 순차 호출에서 0% 였다. 그래서 동시 2개, 호출 사이 0.12초, 실패 시 대기 후 재시도로 받는다. 기본 요청 도구의 User-Agent 도 400 으로 거부하므로 브라우저 형태의 값을 보낸다.
- 한 번에 상세를 받는 새 공연은 250건까지(약 1분). 첫 수집은 여러 번 나눠 호출해야 모두 채워지고, 이후에는 하루 새 공연만 채운다.
- 공통 코드(`EventRow`, 가까운 장소 연결)는 `supabase/functions/_shared/events.ts` 에 있다.

배포와 스케줄은 `supabase/cron/kopis.sql` 의 안내를 따른다(시크릿 `KOPIS_API_KEY`).

## 관광 행사 수집 (TourAPI)

`supabase/functions/collect-tourapi/` 가 한국관광공사 국문 관광정보 서비스(KorService2)의 `searchFestival2` 로 서울 행사(`lDongRegnCd=11`)를 받아 `events` 에 저장한다(`source = 'tourapi'`). 출처: 한국관광공사. 서비스 화면에 출처를 표기해야 한다.

- 응답에 좌표(`mapx` 경도, `mapy` 위도)가 있어 추가 호출 없이 한 번에 끝난다. 서울 행사 약 190건 중 끝나지 않은 것은 수십 건이다.
- 인증키는 data.go.kr 의 일반 인증키를 `TOURAPI_KEY` 로 쓴다(디코딩 값을 그대로 넣으면 URL 인코딩은 코드가 한다).
- 시작일 조건이 "그 날 이후 진행 중"이 아니라서 1년 전부터 요청한 뒤 종료일로 거른다.
- 운영에 쓰려면 data.go.kr 에서 활용 사례 등록이 필요할 수 있다.

배포와 스케줄은 `supabase/cron/tourapi.sql` 의 안내를 따른다.

## 출처가 다른 같은 행사 묶기

서울시 문화행사, KOPIS, TourAPI 가 같은 행사를 각자 올리는 경우가 있어(마포아트센터 청소년극 페스티벌, 서울라이트 등) `private.dedupe_events()` 가 하나만 보이게 한다. 원본은 지우지 않고 `events.duplicate_of` 에 대표 행사의 id 를 적으며, 공개 조회(RLS)는 `duplicate_of` 가 비어 있는 행사만 돌려준다.

- 같은 행사로 보는 조건: 출처가 다르고, 기간이 겹치고, 장소가 500m 안이며, 제목에서 글자·숫자만 남겼을 때 한쪽이 다른 쪽에 들어 있다(짧은 쪽 6자 이상). 좌표가 없는 행사는 비교하지 않는다.
- 대표 우선순위: manual > kopis > seoul_culture > tourapi. KOPIS 가 가격·시간·연령 정보가 가장 풍부하다.
- 매번 전체를 다시 계산하므로 몇 번을 실행해도 같고, 대표가 삭제되면 다음 실행에서 가려졌던 쪽이 다시 보인다. 수집기는 `duplicate_of` 를 건드리지 않는다.
- 2026-12-07 운영 데이터 기준 1,415건 중 38건이 묶였다(서울시↔KOPIS 대부분, 서울시↔TourAPI 일부). 스케줄은 `supabase/cron/events.sql` 의 3) 이다.

## 추천 가중치 조정

점수식은 여섯 항목(혼잡도 C, 연령대 소비 A, 취향 P, 이동 D, 날씨 W, 예산 B)의 가중합이다. 기본 가중치는 모임 목적별 표(`WEIGHTS`, `src/lib/recommend.ts`)이고, `adjustWeights()` 가 선택된 조건에 따라 항목별 배수를 곱한 뒤 합이 1 이 되게 다시 맞춘다. 조정한 항목과 이유는 `recommendations.result.meta.adjustments` 에 저장되어 결과 화면에 보인다. 이유 문장은 개인을 가리키지 않는다(결과는 그룹원 모두와 공유 링크로 보이기 때문).

| 항목 | 조건 | 배수 |
| --- | --- | --- |
| 이동 D | 이동 허용도가 '적게'인 사람이 있음 | ×2 |
| 예산 B | 예산대 1(3만원 이하) / 3 이상(10만원 이상) | ×2 / ×0.5 |
| 취향 P | 아무도 취향을 고르지 않음 / 한 명당 평균 4개 이상 | ×0.5 / ×2 |
| 혼잡도 C | '한적하게'를 고른 사람이 있음 / 모두 '활기차게' | ×2 / ×0.5 |

날씨 W 와 연령대 A 는 조정하지 않는다. W 는 점수 차이가 거의 없어(실내 0.8 고정) 비중을 바꿔도 순위가 안 바뀌고, A 는 이미 순위에 가장 큰 영향을 주며 연령대가 다양할수록 어느 쪽이 좋다는 근거가 없다. '모두 이동 상관없음'도 이동 점수가 모두 1 이라 조정하지 않는다.

이동 점수 D 는 사람마다 `가까움 × (1 − 허용 초과 비율)` 의 평균이다. 가까움은 허용 시간(적게 30분, 보통 60분) 안에서 1 → 0.2 로 줄고, '상관없음'은 항상 1 이다. 허용 안에서도 가까울수록 높아야 이동 비중을 올렸을 때 순위가 바뀐다(2026-12-07 실데이터에서 D 점수의 표준편차가 0.014 → 0.106).

배수는 실데이터 121곳 시뮬레이션으로 정한 시작값이며 사용자 테스트 뒤에 조정한다. `EngineInput.weightsOverride` 로 조정 없는 기본 가중치와 비교할 수 있다.

### 후보 선별과 다시 추천 (2026-12-07 시뮬레이션으로 검증)

실데이터 121곳과 무작위 시나리오(사람 2~6명, 출발지는 6 km 안에 모임, 이동시간은 카카오 값에 맞춰 `6 + 2×km` 분으로 가정)로 비교했다.

- **배수를 비율식으로 바꾸는 안은 채택하지 않았다.** '적게'·'한적하게'를 고른 인원 비율에 따라 배수를 연속으로 바꿔 봤지만 상위 3곳의 평균 이동시간·혼잡도와 결과 변화량이 단계식과 거의 같았다(예: '적게' 3/6명일 때 21.8분 대 23.8분). 이동 허용은 후보 제외 규칙이 결과를 거의 정하고, 한적함은 취향·기분 항목도 같이 움직이기 때문이다. 측정되는 이득이 없어 단계식을 유지한다.
- **같은 조건이면 같은 결과가 나오는 것은 의도다.** 점수에 무작위가 없어야 이유를 설명하고 테스트할 수 있다. 대신 "다시 추천받기"는 이전에 이 요청에서 추천한 곳을 빼고 고른다(`previouslyRecommended`). 3곳이 안 채워지면 제외 없이 다시 고른다.
- **후보 선별에 직선거리 어림을 넣었다.** 예전에는 이동을 뺀 점수로 상위 8곳을 골랐더니, 그 뒤 '적게 움직여요' 제외에 걸려 최종 후보가 3곳보다 적게 남는 일이 있었다(시뮬레이션에서 6.5%, 0곳 1.3%). 지금은 `estimateMinutes`(1 km 당 1.2분, 어떤 대중교통·도보보다 빨라 실제보다 길게 나오지 않는 하한)를 후보 선별 단계에만 넣는다. 3곳을 채우는 비율이 93.5% → 99.5%로, 이전 제외 후 다시 추천이 3곳을 채우는 비율이 85% → 96%로 올랐다. 카카오 조회 수(건당 약 30회)는 그대로이고 어림값은 저장하거나 보여주지 않는다. 후보를 12곳으로 늘리면 100%에 가깝지만 조회가 1.5배라 8곳을 유지한다.
- 시나리오는 실제 사용자 분포가 아니라 가정이다. 사용자 테스트로 이동시간 모델(`6 + 2×km`)과 비율을 다시 확인한다.

## 운영 스케줄 한눈에

모두 pg_cron 이고 시각은 KST 다. 등록 SQL 은 `supabase/cron/` 에 있고, 마이그레이션이 아니라 직접 한 번 실행한다.

| 작업 | 주기·시각 | 하는 일 | 등록 파일 |
| --- | --- | --- | --- |
| `collect-citydata` | 30분마다 | 121곳 실시간 데이터를 `snapshots` 에 저장 | `collector.sql` |
| `purge-snapshots` | 04:00 | 3일 지난 스냅샷 삭제 | `collector.sql` |
| `collect-events` | 03:30 | 서울시 문화행사 수집 | `events.sql` |
| `collect-kopis` | 03:50 | KOPIS 서울 공연 수집 | `kopis.sql` |
| `collect-tourapi` | 04:00 | 한국관광공사 행사 수집 | `tourapi.sql` |
| `purge-events` | 04:10 | 보존 기간이 지난 행사 삭제 | `events.sql` |
| `dedupe-events` | 04:20 | 출처가 다른 같은 행사 묶기 | `events.sql` |
| `purge-cron-history` | 04:30 | 7일 지난 pg_cron 실행 기록 삭제 | `maintenance.sql` |

## 추천 결과에 행사 표시

추천을 계산할 때(`src/lib/recommend-run.ts` 의 `eventsNear`) 추천된 3곳 각각에 대해 요청 날짜(`target_date`)에 열리는 행사를 찾아 `recommendations.result.events`(place_id → 행사 목록)에 저장하고, 결과 카드에 "이 날 근처에서 열리는 행사"로 보여 준다.

- 연결 기준은 `events.area_cd`(수집 때 1.5 km 안 가장 가까운 장소로 연결한 값)다. 연결이 안 된 행사(약 190건)는 나오지 않는다.
- service role 은 RLS 를 건너뛰므로 `is_published` 이고 `duplicate_of` 가 비어 있는 행사만 직접 걸러 조회한다.
- 기간이 짧은 행사를 앞에 두고 장소마다 3개까지만 담는다. 상설·장기 전시보다 그날 열리는 행사가 더 의미 있다.
- 점수에는 반영하지 않는다. 행사 유무로 순위를 바꾸려면 "새로운 경험" 기분이나 놀거리 목적과 묶는 규칙이 필요한데, 근거 데이터가 쌓인 뒤에 정한다.
- 행사 조회가 실패해도 추천은 그대로 저장한다. 이 기능 이전에 저장된 결과에는 `events` 가 없어 행사 영역이 나오지 않는다.

## DB 점검

`supabase db advisors --remote` 로 보안·성능 점검을 돌린다. 2026-12-07 점검에서 나온 것과 처리는 다음과 같다.

- 중복 인덱스(`snapshots`): 마이그레이션 `…db_cleanup` 에서 제거.
- `rls_auto_enable()` 을 anon·authenticated 가 호출 가능: 같은 마이그레이션에서 실행 권한 회수.
- `get_shared_recommendation`(anon)과 `cast_vote`, `join_group` 등 로그인 사용자용 RPC 의 SECURITY DEFINER 경고: 공유 링크와 그룹 기능을 위한 의도된 공개다. 공유 링크는 추측하기 어려운 추천 id 가 곧 열쇠이고, 나머지 RPC 는 함수 안에서 호출자(`auth.uid()`)나 그룹 소속을 검사한다. 그대로 둔다.
- 유출된 비밀번호 보호(Auth) 꺼짐: Supabase 대시보드 설정이며 플랜 제한이 있다. 이메일 가입자가 늘기 전에 켠다.
