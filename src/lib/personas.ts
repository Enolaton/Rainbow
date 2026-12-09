// 알파테스트 기준 페르소나 10명. 추천 엔진을 바꿀 때마다 같은 사람들로 결과를 비교하려고 고정한 값이다.
// 이 파일의 사람·조건은 임의로 바꾸지 않는다. 바꿔야 하면 docs/PERSONAS.md 의 변경 이력에 이유를 남긴다.
// 실행: scripts/alpha-test.ts (운영 데이터 스냅샷이 필요하다. docs/PERSONAS.md 참고).

import type { GroupType, Person } from "./recommend.ts";

export interface PersonaMember extends Person {
  /** 출발 지역: places.area_nm 과 같은 이름 */
  start: string;
}

export interface Persona {
  key: string;
  title: string;
  /** 언제 가는지. 그 요일·시간대의 평소 혼잡도로 비교한다(2026-12-08 추가). */
  when: { day: "weekend" | "weekday"; time: "day" | "evening" };
  groupType: GroupType;
  /** 1~5 (profile.ts 의 BUDGET_BANDS) */
  budget: number;
  /** outings.ts 의 PURPOSES 키. 비면 '골고루' */
  purposes: string[];
  story: string;
  /** 이 사람들이 특히 시험하는 것 */
  tests: string;
  members: PersonaMember[];
}

const m = (
  id: string,
  age_band: string,
  start: string,
  likes: string[],
  dislikes: string[],
  mood: string,
  tolerance: Person["tolerance"],
): PersonaMember => ({ id, age_band, start, likes, dislikes, mood, tolerance });

export const PERSONAS: readonly Persona[] = [
  {
    key: "P01",
    when: { day: "weekend", time: "day" },
    title: "20대 후반 커플의 토요일 데이트",
    groupType: "date",
    budget: 3,
    purposes: ["culture", "cafe", "meal"],
    story: "전시 보고 카페 가고 저녁 먹고 싶다. 둘 다 이동은 보통.",
    tests: "목적 3개 중 지역 목적(전시)이 상위에 들어오는지",
    members: [
      m("a", "20", "홍대입구역(2호선)", ["카페", "전시·미술관"], [], "new", "normal"),
      m("b", "30", "건대입구역", ["맛집", "영화·공연"], [], "food", "normal"),
    ],
  },
  {
    key: "P02",
    when: { day: "weekday", time: "evening" },
    title: "30대 친구 4명의 저녁 모임",
    groupType: "friends",
    budget: 3,
    purposes: ["meal"],
    story: "각자 사는 곳이 달라서 중간쯤에서 맛있게 먹고 수다. 활기찬 곳.",
    tests: "여러 출발지의 중간 지점, 식사 목적, 예산 상한 지키기",
    members: [
      m("a", "30", "강남역", ["맛집"], [], "lively", "normal"),
      m("b", "30", "잠실역", ["맛집", "카페"], [], "lively", "normal"),
      m("c", "30", "사당역", ["맛집"], [], "food", "any"),
      m("d", "30", "서울역", ["맛집", "영화·공연"], [], "lively", "normal"),
    ],
  },
  {
    key: "P03",
    when: { day: "weekend", time: "day" },
    title: "3세대 가족 4명의 일요일 외출",
    groupType: "family",
    budget: 4,
    purposes: ["walk", "meal"],
    story: "60대 부모님 모시고 아이(10대)와. 많이 걷거나 이동하기 싫고 조용히 산책하고 맛있게.",
    tests: "이동 '적게' 2명, 쇼핑 비선호, 식사·산책 동시 목적",
    members: [
      m("a", "40", "잠실새내역", ["공원·산책", "맛집"], ["쇼핑"], "calm", "little"),
      m("b", "40", "잠실새내역", ["맛집"], [], "calm", "normal"),
      m("c", "60", "잠실새내역", ["공원·산책"], [], "calm", "little"),
      m("d", "10", "잠실새내역", ["액티비티"], [], "lively", "normal"),
    ],
  },
  {
    key: "P04",
    when: { day: "weekend", time: "day" },
    title: "20대 중반 혼자 나들이",
    groupType: "solo",
    budget: 2,
    purposes: ["culture", "cafe"],
    story: "혼자 전시 보고 조용한 카페. 지출은 많이 쓰기 싫다.",
    tests: "1인 그룹, 낮은 예산, 취향 많이 선택",
    members: [m("a", "20", "신촌·이대역", ["전시·미술관", "카페", "서점·도서관"], [], "calm", "normal")],
  },
  {
    key: "P05",
    when: { day: "weekend", time: "evening" },
    title: "대학생 5명의 용돈 모임",
    groupType: "friends",
    budget: 1,
    purposes: ["activity", "meal"],
    story: "돈이 없다. 싸게 먹고 뭔가 체험하거나 같이 놀 곳. 이동은 상관없음.",
    tests: "가장 낮은 예산, 이동 '상관없음' 다수, 액티비티·체험(데이터가 약한 목적)",
    members: [
      m("a", "20", "신림역", ["맛집", "액티비티"], [], "lively", "any"),
      m("b", "20", "건대입구역", ["맛집"], [], "lively", "any"),
      m("c", "20", "회기역", ["액티비티", "카페"], [], "new", "normal"),
      m("d", "20", "성신여대입구역", ["맛집"], [], "lively", "any"),
      m("e", "20", "혜화역", ["체험·공방", "맛집"], [], "new", "normal"),
    ],
  },
  {
    key: "P06",
    when: { day: "weekday", time: "evening" },
    title: "직장 동료 6명의 회식",
    groupType: "friends",
    budget: 4,
    purposes: ["meal"],
    story: "퇴근 후 모여 고기에 술 한잔. 여의도·강남·종로 쪽에서 모인다. 시끄러워도 괜찮다.",
    tests: "6명 규모, 30~40대 혼합, 예산 넉넉, 활기 선호",
    members: [
      m("a", "30", "여의도", ["맛집"], [], "lively", "normal"),
      m("b", "30", "강남역", ["맛집"], [], "lively", "normal"),
      m("c", "40", "서울역", ["맛집"], [], "food", "normal"),
      m("d", "40", "신도림역", ["맛집"], [], "lively", "any"),
      m("e", "30", "합정역", ["맛집", "카페"], [], "lively", "normal"),
      m("f", "40", "왕십리역", ["맛집"], [], "food", "normal"),
    ],
  },
  {
    key: "P07",
    when: { day: "weekday", time: "day" },
    title: "50대 부부의 평일 데이트",
    groupType: "date",
    budget: 4,
    purposes: ["walk", "culture"],
    story: "조용히 걷고 고궁이나 전시를 보고 싶다. 사람 많은 곳은 싫다. 이동은 적게.",
    tests: "50대 연령 소비 데이터, 한적함, 이동 '적게', 붐비는 곳 회피",
    members: [
      m("a", "50", "서울역", ["공원·산책", "전시·미술관"], ["쇼핑"], "calm", "little"),
      m("b", "50", "서울역", ["공원·산책", "서점·도서관"], [], "calm", "little"),
    ],
  },
  {
    key: "P08",
    when: { day: "weekend", time: "day" },
    title: "20대 혼자 쇼핑과 영화",
    groupType: "solo",
    budget: 3,
    purposes: ["shopping", "show"],
    story: "쉬는 날 혼자 쇼핑하고 영화나 공연을 보고 싶다. 멀어도 괜찮다.",
    tests: "쇼핑·공연 목적, 이동 '상관없음'(멀리 추천되는 문제)",
    members: [m("a", "20", "수유역", ["쇼핑", "영화·공연"], [], "lively", "any")],
  },
  {
    key: "P09",
    when: { day: "weekend", time: "day" },
    title: "30대 부부와 유아의 주말",
    groupType: "family",
    budget: 3,
    purposes: ["walk", "cafe"],
    story: "아이(10대 미만) 데리고 공원에서 놀고 카페. 사람 붐비는 건 피하고 가까이.",
    tests: "10대 미만 연령 처리, 이동 '적게', 붐빔 회피, 가까운 후보가 적을 때",
    members: [
      m("a", "30", "천호역", ["공원·산책", "카페"], [], "calm", "little"),
      m("b", "30", "천호역", ["카페"], [], "calm", "little"),
      m("c", "10", "천호역", ["액티비티"], [], "lively", "normal"),
    ],
  },
  {
    key: "P10",
    when: { day: "weekend", time: "evening" },
    title: "목적 없이 놀러 가는 친구 3명",
    groupType: "friends",
    budget: 2,
    purposes: [],
    story: "딱히 정한 건 없고 구경하며 놀자. 공원은 별로. 예산은 낮은 편.",
    tests: "목적 비움('골고루'), 비선호 제외 규칙, 연령 20~30 혼합",
    members: [
      m("a", "20", "홍대입구역(2호선)", ["맛집", "쇼핑"], ["공원·산책"], "lively", "normal"),
      m("b", "20", "신촌·이대역", ["카페"], ["공원·산책"], "new", "normal"),
      m("c", "30", "이태원역", ["맛집", "영화·공연"], [], "lively", "any"),
    ],
  },
];
