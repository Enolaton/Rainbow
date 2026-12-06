// 카카오맵 경로 API 호출(서버 전용). 키는 서버 환경 변수 KAKAO_REST_API_KEY 에만 둔다(NEXT_PUBLIC_ 금지).
// 응답 해석과 점수 계산은 travel.ts. 약관의 응답 저장 허용 여부가 확인되기 전까지 결과를 저장하지 않는다.

import {
  haversineKm,
  parseTransitMinutes,
  parseWalkMinutes,
  pickFastest,
  WALK_CHECK_KM,
  type RouteTime,
} from "./travel.ts";

export interface LatLng {
  lat: number;
  lng: number;
}

const BASE = "https://dapi.kakao.com/v2/routing";
const TIMEOUT_MS = 5000;

async function call(path: "publictraffic" | "walk", from: LatLng, to: LatLng): Promise<unknown | null> {
  const key = process.env.KAKAO_REST_API_KEY?.trim();
  if (!key) {
    console.error("KAKAO_REST_API_KEY 가 설정돼 있지 않아요.");
    return null;
  }
  // 카카오는 x=경도, y=위도 순서다.
  const url = `${BASE}/${path}?start_x=${from.lng}&start_y=${from.lat}&end_x=${to.lng}&end_y=${to.lat}`;
  try {
    const res = await fetch(url, {
      headers: { Authorization: `KakaoAK ${key}` },
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      // 한도 초과는 400 과 코드 -10. 본문 상세는 남기지 않는다.
      console.error(`kakao ${path} failed: HTTP ${res.status}`);
      return null;
    }
    return await res.json();
  } catch (e) {
    console.error(`kakao ${path} failed:`, e instanceof Error ? e.name : "error");
    return null;
  }
}

/**
 * 출발지에서 장소까지 가장 빠른 이동시간. 대중교통을 조회하고, 가까우면 도보도 조회해 빠른 쪽을 쓴다.
 * 조회에 실패하면 null — 호출한 쪽은 이동시간 항목 없이 성향 점수만으로 추천한다.
 */
export async function travelTime(from: LatLng, to: LatLng): Promise<RouteTime | null> {
  const near = haversineKm(from, to) <= WALK_CHECK_KM;
  const [transitBody, walkBody] = await Promise.all([
    call("publictraffic", from, to),
    near ? call("walk", from, to) : Promise.resolve(null),
  ]);
  return pickFastest(
    transitBody ? parseTransitMinutes(transitBody) : null,
    walkBody ? parseWalkMinutes(walkBody) : null,
  );
}
