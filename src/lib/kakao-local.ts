// 카카오 로컬 검색 호출(서버 전용). 키는 서버 환경 변수 KAKAO_REST_API_KEY 에만 둔다.
// 출발 지역(지하철역)을 찾는 데만 쓴다. 검색어는 외부에 보내지만 사용자 식별 정보는 보내지 않는다.

import { parseNearby, type Nearby, type NearbyCategory } from "./itinerary.ts";
import { parseStations, type Region } from "./regions.ts";

const URL = "https://dapi.kakao.com/v2/local/search/keyword.json";
const TIMEOUT_MS = 5000;
/** 카카오 장소 분류 코드: 지하철역 */
const SUBWAY = "SW8";

/** 지하철역을 이름으로 찾는다. 호출에 실패하면 null. */
export async function searchStations(query: string): Promise<Region[] | null> {
  const key = process.env.KAKAO_REST_API_KEY?.trim();
  if (!key) {
    console.error("KAKAO_REST_API_KEY 가 설정돼 있지 않아요.");
    return null;
  }
  try {
    const res = await fetch(`${URL}?size=10&category_group_code=${SUBWAY}&query=${encodeURIComponent(query)}`, {
      headers: { Authorization: `KakaoAK ${key}` },
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      console.error(`kakao local failed: HTTP ${res.status}`);
      return null;
    }
    return parseStations(await res.json());
  } catch (e) {
    console.error("kakao local failed:", e instanceof Error ? e.name : "error");
    return null;
  }
}

const CATEGORY_URL = "https://dapi.kakao.com/v2/local/search/category.json";

/** 한 지점 주변(반경 1km)의 식당(FD6)·카페(CE7)를 가까운 순으로 찾는다. 호출에 실패하면 null. */
export async function searchNearby(center: { lat: number; lng: number }, category: NearbyCategory): Promise<Nearby[] | null> {
  const key = process.env.KAKAO_REST_API_KEY?.trim();
  if (!key) {
    console.error("KAKAO_REST_API_KEY 가 설정돼 있지 않아요.");
    return null;
  }
  try {
    const url = `${CATEGORY_URL}?category_group_code=${category}&x=${center.lng}&y=${center.lat}&radius=1000&sort=distance&size=15`;
    const res = await fetch(url, {
      headers: { Authorization: `KakaoAK ${key}` },
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      console.error(`kakao category failed: HTTP ${res.status}`);
      return null;
    }
    return parseNearby(await res.json());
  } catch (e) {
    console.error("kakao category failed:", e instanceof Error ? e.name : "error");
    return null;
  }
}
