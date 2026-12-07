// 행사 수집기(서울시·KOPIS·TourAPI)가 함께 쓰는 타입과 장소 연결 함수.
// Deno(Edge Function)와 Node(테스트) 양쪽에서 쓰므로 런타임 전용 API 를 쓰지 않는다.

export interface EventRow {
  source: "seoul_culture" | "kopis" | "tourapi";
  source_id: string;
  title: string;
  category: string | null;
  venue: string | null;
  start_date: string;
  end_date: string;
  time_text: string | null;
  lat: number | null;
  lng: number | null;
  is_free: boolean | null;
  price_text: string | null;
  target_audience: string | null;
  url: string | null;
  image_url: string | null;
}

export interface PlaceGeo {
  area_cd: string;
  lat: number | null;
  lng: number | null;
}

export type SavedEvent = EventRow & { area_cd: string | null; last_seen_at: string };

/** 좌표가 있고 maxDistanceM 안에 장소가 있으면 가장 가까운 장소의 area_cd. */
export function nearestArea(e: { lat: number | null; lng: number | null }, places: PlaceGeo[], maxDistanceM: number): string | null {
  if (e.lat === null || e.lng === null) return null;
  let best: string | null = null;
  let bestD = maxDistanceM;
  for (const p of places) {
    const d = distanceM(e.lat, e.lng, p.lat as number, p.lng as number);
    if (d <= bestD) {
      best = p.area_cd;
      bestD = d;
    }
  }
  return best;
}

/** 두 좌표 사이의 거리(미터, 하버사인). */
export function distanceM(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLng = (lng2 - lng1) * rad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(a));
}
