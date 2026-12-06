// 행정동 목록(data/dongs.json) 조회. 시·도 → 시·군·구 → 행정동 순으로 고르는 화면에 쓴다.
// 데이터는 scripts/build-dongs.mjs 가 만든다. 출처: 통계청(SGIS) 행정동 경계를 바탕으로 한 vuski/admdongkor (CC BY 4.0).

import type { Region } from "./regions.ts";

/**
 * 행정동 데이터 출처 표시. 원저장소 LICENSE-DATA §3 의 문구를 따르고(SGIS 출처, 공공누리 제1유형, 가공자,
 * CC BY 4.0), 우리가 동마다 대표점만 뽑아 쓴 변경 사실을 덧붙인다. 이 데이터를 보여 주는 화면에는 항상 함께 둔다.
 */
export const DONG_ATTRIBUTION = {
  text:
    "본 데이터는 통계청 통계지리정보서비스(SGIS)에서 공공누리 제1유형(출처표시)으로 개방한 행정동 경계를 vuski/admdongkor가 가공해 CC BY 4.0으로 배포한 것이며, 무지개는 여기서 동마다 대표 좌표만 추출해 사용했습니다.",
  links: [
    { label: "SGIS", href: "https://sgis.kostat.go.kr" },
    { label: "vuski/admdongkor", href: "https://github.com/vuski/admdongkor" },
    { label: "CC BY 4.0", href: "https://creativecommons.org/licenses/by/4.0/deed.ko" },
  ],
} as const;

/** { 시·도: { 시·군·구: [[행정동, 위도, 경도], ...] } } */
export type DongTree = Record<string, Record<string, [string, number, number][]>>;

export function sidoList(tree: DongTree): string[] {
  return Object.keys(tree);
}

export function sggList(tree: DongTree, sido: string): string[] {
  return Object.keys(tree[sido] ?? {});
}

export function dongList(tree: DongTree, sido: string, sgg: string): string[] {
  return (tree[sido]?.[sgg] ?? []).map((d) => d[0]);
}

/** 고른 세 단계에 해당하는 출발 지역. 없으면 null. 이름은 "서울특별시 성동구 성수1가1동" 형태다. */
export function findDong(tree: DongTree, sido: string, sgg: string, dong: string): Region | null {
  const hit = tree[sido]?.[sgg]?.find((d) => d[0] === dong);
  if (!hit) return null;
  // 시·군·구가 없는 시(세종 등)는 시·도와 같은 이름이 들어 있어 한 번만 쓴다.
  const label = sgg === sido ? `${sido} ${dong}` : `${sido} ${sgg} ${dong}`;
  return { label, lat: hit[1], lng: hit[2] };
}
