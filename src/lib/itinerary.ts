// 일정 만들기: 주변 식당·카페 검색 결과 해석과 확정할 일정의 검증. 순수 함수라 테스트할 수 있다.
// 카카오 호출은 kakao-local.ts.

import { roundPoint } from "./regions.ts";

/** 일정 항목 종류. 첫 항목은 place(추천 장소), 나머지는 가게·시설 종류다(docs/ITEMS_DESIGN.md §2). DB 의 outing_items.kind 와 같아야 한다. */
export type ItemKind = "place" | "restaurant" | "cafe" | "park" | "shopping" | "culture" | "drink" | "activity";
export const ITEM_KINDS: readonly ItemKind[] = ["place", "restaurant", "cafe", "park", "shopping", "culture", "drink", "activity"];
export const KIND_LABELS: Record<ItemKind, string> = {
  place: "갈 곳",
  restaurant: "식당",
  cafe: "카페",
  park: "공원",
  shopping: "쇼핑",
  culture: "문화",
  drink: "술",
  activity: "체험",
};
/** 지금 화면에서 직접 담을 수 있는 종류(카카오 음식점·카페 검색). 나머지 종류는 카드 추천 단계에서 연다. */
export const ADDABLE_KINDS: readonly ItemKind[] = ["restaurant", "cafe", "drink"];
/** 담을 수 있는 종류별로 찾는 카카오 분류. 식당과 술은 둘 다 음식점(FD6)에서 찾는다. */
export const KIND_CATEGORY: Partial<Record<ItemKind, NearbyCategory>> = { restaurant: "FD6", cafe: "CE7", drink: "FD6" };
export const MAX_ITEMS = 12;

/** 카카오 장소 분류 코드: 음식점, 카페 */
export type NearbyCategory = "FD6" | "CE7";
export const NEARBY_CATEGORIES: readonly NearbyCategory[] = ["FD6", "CE7"];

export interface Nearby {
  name: string;
  address: string;
  lat: number;
  lng: number;
  url: string | null;
  /** 화면에 보여 줄 분류. 예: "한식 · 곰탕", "일식 · 참치회", "분식" */
  kind_label: string;
  /** 카카오 분류의 2단계(큰 분류). 예: "한식", "술집", "카페". 없으면 빈 문자열 */
  group: string;
}

const KAKAO_PLACE_URL = /^https:\/\/place\.map\.kakao\.com\//;

/** 3단계 분류가 음식 종류를 나눠 주는 큰 분류. 나머지(분식·치킨·패스트푸드 등)의 3단계는 가게 이름(브랜드)이 들어와 보여 주지 않는다. */
const DETAIL_GROUPS = ["한식", "일식", "양식", "중식"];

/** 카카오 분류 문자열("음식점 > 한식 > 곰탕")을 큰 분류와 화면용 문구로 나눈다. */
export function parseCategory(categoryName: unknown): { group: string; label: string } {
  const parts = typeof categoryName === "string" ? categoryName.split(">").map((p) => p.trim()).filter(Boolean) : [];
  const group = parts[1] ?? "";
  const detail = parts[2] ?? "";
  const label = group && detail && DETAIL_GROUPS.includes(group) ? `${group} · ${detail}` : group;
  return { group, label };
}

/** 식당 항목에서 빼는 큰 분류: 술집은 "술"로, 간식은 "카페"로 가고 나머지는 식사가 아니다(docs/ITEMS_DESIGN.md §4). */
const NOT_RESTAURANT = ["술집", "간식", "카페", "구내식당", "식품판매", "기사식당"];

/** 종류에 맞는 후보인지: 식당은 식사가 아닌 분류를 빼고, 술은 술집만, 카페는 카페·간식(베이커리·디저트)만 받는다. */
export function acceptsKind(kind: ItemKind, group: string): boolean {
  if (kind === "restaurant") return group !== "" && !NOT_RESTAURANT.includes(group);
  if (kind === "drink") return group === "술집";
  return group === "카페" || group === "간식";
}

/** 카카오 키워드/카테고리 검색 응답을 후보로 바꾼다. 좌표가 이상하거나 이름이 없으면 건너뛴다. 카카오가 가까운 순으로 주므로 순서는 그대로 둔다. */
export function parseNearby(body: unknown, limit = 15): Nearby[] {
  const docs = (body as { documents?: unknown } | null)?.documents;
  if (!Array.isArray(docs)) return [];
  const out: Nearby[] = [];
  for (const d of docs as Record<string, unknown>[]) {
    const name = typeof d.place_name === "string" ? d.place_name.trim().slice(0, 60) : "";
    const p = roundPoint(Number(d.y), Number(d.x));
    if (!name || !p) continue;
    const road = typeof d.road_address_name === "string" ? d.road_address_name : "";
    const addr = typeof d.address_name === "string" ? d.address_name : "";
    // 카카오 검색 응답은 http:// 로 주므로 https 로 바꿔 받는다(링크는 https 만 허용한다).
    const raw = typeof d.place_url === "string" ? d.place_url.replace(/^http:\/\//, "https://") : "";
    const url = KAKAO_PLACE_URL.test(raw) ? raw : null;
    const { group, label } = parseCategory(d.category_name);
    out.push({ name, address: (road || addr).slice(0, 100), ...p, url, kind_label: label, group });
  }
  return out.slice(0, limit);
}

/** 한 번에 보여 주는 카드 수(docs/ITEMS_DESIGN.md §7: 10장 묶음). */
export const DECK_SIZE = 10;
/** 처음에 서로 다른 분류로 보여 주는 카드 수(취향 탐색). */
export const EXPLORE_COUNT = 3;
/** 카드에 대한 반응. 좋아요만 표다. */
export const REACTIONS = ["like", "dislike", "hold"] as const;
export type Reaction = (typeof REACTIONS)[number];

/** 카드 묶음에 넣는 카드(DB 의 item_cards 와 같은 모양). */
export interface DeckCard {
  name: string;
  address: string | null;
  lat: number;
  lng: number;
  url: string | null;
  label: string | null;
  grp: string | null;
  reason: string;
}

/**
 * 가까운 순 후보에서 카드 묶음을 만든다. 처음 EXPLORE_COUNT 장은 서로 다른 큰 분류로 골라 취향을 탐색하고,
 * 나머지는 가까운 순으로 채운다. 카드마다 보여 주는 이유 한 줄을 붙인다. 거리는 보여 주지 않는다(결정 2026-12-10).
 */
export function pickDeck(nearby: Nearby[], baseName: string, size = DECK_SIZE): DeckCard[] {
  const card = (n: Nearby, reason: string): DeckCard => ({
    name: n.name,
    address: n.address || null,
    lat: n.lat,
    lng: n.lng,
    url: n.url,
    label: n.kind_label || null,
    grp: n.group || null,
    reason,
  });
  const explore: Nearby[] = [];
  const seenGroups = new Set<string>();
  for (const n of nearby) {
    if (explore.length >= EXPLORE_COUNT) break;
    if (!n.group || seenGroups.has(n.group)) continue;
    seenGroups.add(n.group);
    explore.push(n);
  }
  const used = new Set(explore);
  const near = nearby.filter((n) => !used.has(n));
  return [
    ...explore.map((n) => card(n, "여러 종류를 보여 드리려고 골랐어요")),
    ...near.map((n) => card(n, `${baseName}에서 가까운 순이에요`)),
  ].slice(0, size);
}

/** 최소 기준: 좋아요가 투표자의 절반 이상이어야 기준을 넘긴다(1명 1표, 4명 2표, 8명 4표). */
export const likesNeeded = (voters: number) => Math.ceil(voters / 2);

/**
 * react_card 의 오류를 화면용 문구로 바꾼다. P0001·P0002 는 DB 가 사용자용 문구로 던진 것이라 그대로 보여 주고,
 * 그 밖의 오류는 내부 내용을 숨긴다. 28000 은 로그인이 풀린 경우다.
 */
export function reactErrorMessage(error: { code?: string; message?: string }): string {
  if (error.code === "28000") return "로그인이 풀렸어요. 다시 로그인해 주세요.";
  if ((error.code === "P0001" || error.code === "P0002") && error.message) return error.message;
  return "저장하지 못했어요. 잠시 후 다시 시도해 주세요.";
}
