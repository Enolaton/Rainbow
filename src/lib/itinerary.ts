// 일정 만들기: 주변 식당·카페 검색 결과 해석과 확정할 일정의 검증. 순수 함수라 테스트할 수 있다.
// 카카오 호출은 kakao-local.ts.

import { inKorea } from "./outings.ts";
import { roundPoint } from "./regions.ts";

export type ItemKind = "main" | "lunch" | "dinner" | "cafe" | "drink";
export const ITEM_KINDS: readonly ItemKind[] = ["main", "lunch", "dinner", "cafe", "drink"];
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
  /** 카카오 분류 중 마지막 단계. 예: "한식", "카페" */
  kind_label: string;
  /** 기준 장소에서의 거리(m) */
  distance: number | null;
}

const KAKAO_PLACE_URL = /^https:\/\/place\.map\.kakao\.com\//;

/** 카카오 키워드/카테고리 검색 응답을 후보로 바꾼다. 좌표가 이상하거나 이름이 없으면 건너뛴다. */
export function parseNearby(body: unknown, limit = 10): Nearby[] {
  const docs = (body as { documents?: unknown } | null)?.documents;
  if (!Array.isArray(docs)) return [];
  const out: Nearby[] = [];
  for (const d of docs as Record<string, unknown>[]) {
    const name = typeof d.place_name === "string" ? d.place_name.trim().slice(0, 60) : "";
    const p = roundPoint(Number(d.y), Number(d.x));
    if (!name || !p) continue;
    const road = typeof d.road_address_name === "string" ? d.road_address_name : "";
    const addr = typeof d.address_name === "string" ? d.address_name : "";
    const url = typeof d.place_url === "string" && KAKAO_PLACE_URL.test(d.place_url) ? d.place_url : null;
    const cat = typeof d.category_name === "string" ? d.category_name.split(">").pop()!.trim() : "";
    const dist = Number(d.distance);
    out.push({
      name,
      address: (road || addr).slice(0, 100),
      ...p,
      url,
      kind_label: cat,
      distance: Number.isFinite(dist) && d.distance !== "" ? dist : null,
    });
  }
  return out.slice(0, limit);
}

export interface ItemInput {
  kind: ItemKind;
  name: string;
  address: string | null;
  lat: number;
  lng: number;
  url: string | null;
}

export type ItemsParse = { ok: true; value: ItemInput[] } | { ok: false; error: string };

/**
 * 화면이 보낸 일정(JSON)을 검증한다. 주 장소(main)는 맨 앞 한 곳이고, 이름·좌표는 서버가 장소 목록에서 채우므로 mainFrom 으로 받는다.
 * 나머지는 검색 결과에서 고른 값이라 형식과 범위만 확인한다(DB 함수가 한 번 더 확인).
 */
export function parseItems(
  raw: unknown,
  mainFrom: (placeId: number) => { name: string; lat: number; lng: number } | null,
  allowedKinds: readonly ItemKind[],
): ItemsParse {
  if (typeof raw !== "string") return { ok: false, error: "일정을 골라 주세요." };
  let arr: unknown;
  try {
    arr = JSON.parse(raw);
  } catch {
    return { ok: false, error: "일정을 읽지 못했어요." };
  }
  if (!Array.isArray(arr) || arr.length < 1 || arr.length > MAX_ITEMS) {
    return { ok: false, error: `일정은 1~${MAX_ITEMS}곳으로 골라 주세요.` };
  }
  const out: ItemInput[] = [];
  for (const [i, it] of (arr as Record<string, unknown>[]).entries()) {
    if (!it || typeof it !== "object") return { ok: false, error: "일정을 읽지 못했어요." };
    const kind = it.kind as ItemKind;
    if (!ITEM_KINDS.includes(kind)) return { ok: false, error: "일정 종류가 올바르지 않아요." };
    if ((kind === "main") !== (i === 0)) return { ok: false, error: "첫 일정은 추천 장소여야 하고, 나머지는 식당·카페예요." };
    if (kind === "main") {
      const m = typeof it.place_id === "number" ? mainFrom(it.place_id) : null;
      if (!m) return { ok: false, error: "추천 장소를 찾을 수 없어요." };
      out.push({ kind, name: m.name, address: null, lat: m.lat, lng: m.lng, url: null });
      continue;
    }
    if (!allowedKinds.includes(kind)) return { ok: false, error: "이 나들이에 없는 끼니예요." };
    const name = typeof it.name === "string" ? it.name.trim() : "";
    const lat = Number(it.lat);
    const lng = Number(it.lng);
    if (name.length < 1 || name.length > 60 || !inKorea(lat, lng)) return { ok: false, error: "장소 정보가 올바르지 않아요." };
    const address = typeof it.address === "string" && it.address.trim() ? it.address.trim().slice(0, 100) : null;
    const url = typeof it.url === "string" && KAKAO_PLACE_URL.test(it.url) ? it.url : null;
    out.push({ kind, name, address, lat, lng, url });
  }
  return { ok: true, value: out };
}
