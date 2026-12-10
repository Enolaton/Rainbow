// 일정 만들기: 주변 식당·카페 검색 결과 해석과 확정할 일정의 검증. 순수 함수라 테스트할 수 있다.
// 카카오 호출은 kakao-local.ts.

import { inKorea } from "./outings.ts";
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

/** 일정에 새로 담을 항목(검색 결과에서 고른 값). 첫 장소(place)는 따로 확정하므로 여기에 오지 않는다. */
export interface NewItem {
  kind: ItemKind;
  name: string;
  address: string | null;
  lat: number;
  lng: number;
  url: string | null;
}

export type NewItemParse = { ok: true; value: NewItem } | { ok: false; error: string };

/**
 * 화면이 보낸 새 항목(JSON)을 검증한다. 검색 결과에서 고른 값이라 형식과 범위만 확인한다(DB 함수가 한 번 더 확인).
 * 종류는 지금 담을 수 있는 것(allowedKinds)만 받는다.
 */
export function parseNewItem(raw: unknown, allowedKinds: readonly ItemKind[] = ADDABLE_KINDS): NewItemParse {
  if (typeof raw !== "string") return { ok: false, error: "담을 곳을 골라 주세요." };
  let it: unknown;
  try {
    it = JSON.parse(raw);
  } catch {
    return { ok: false, error: "담을 곳을 읽지 못했어요." };
  }
  if (!it || typeof it !== "object" || Array.isArray(it)) return { ok: false, error: "담을 곳을 읽지 못했어요." };
  const o = it as Record<string, unknown>;
  const kind = o.kind as ItemKind;
  if (!allowedKinds.includes(kind)) return { ok: false, error: "고를 수 없는 종류예요." };
  const name = typeof o.name === "string" ? o.name.trim() : "";
  const lat = Number(o.lat);
  const lng = Number(o.lng);
  if (name.length < 1 || name.length > 60 || !inKorea(lat, lng)) return { ok: false, error: "장소 정보가 올바르지 않아요." };
  const address = typeof o.address === "string" && o.address.trim() ? o.address.trim().slice(0, 100) : null;
  const url = typeof o.url === "string" && KAKAO_PLACE_URL.test(o.url) ? o.url : null;
  return { ok: true, value: { kind, name, address, lat, lng, url } };
}
