// 출발 지역(지하철역·행정동) 검색 결과 해석. 순수 함수라 테스트할 수 있다.
// 실제 호출은 kakao-local.ts.

import { inKorea } from "./outings.ts";

export interface Region {
  label: string;
  lat: number;
  lng: number;
}

interface Doc {
  address_name?: unknown;
  place_name?: unknown;
  x?: unknown;
  y?: unknown;
}

function docs(body: unknown): Doc[] {
  const d = (body as { documents?: unknown } | null)?.documents;
  return Array.isArray(d) ? (d as Doc[]) : [];
}

/** 좌표는 소수점 3자리(약 100m)로 줄인다. 한반도 밖이거나 숫자가 아니면 null. */
export function roundPoint(lat: number, lng: number): { lat: number; lng: number } | null {
  if (!inKorea(lat, lng)) return null;
  return { lat: Math.round(lat * 1000) / 1000, lng: Math.round(lng * 1000) / 1000 };
}

/**
 * 카카오 키워드 검색(지하철역 분류) 응답을 후보로 바꾼다.
 * 이름은 "홍대입구역 2호선 (서울 마포구)"처럼 노선과 시·구를 붙여 같은 이름의 역을 구분한다.
 */
export function parseStations(body: unknown, limit = 8): Region[] {
  const out: Region[] = [];
  const seen = new Set<string>();
  for (const d of docs(body)) {
    const place = typeof d.place_name === "string" ? d.place_name.trim() : "";
    if (!place) continue;
    const area = typeof d.address_name === "string" ? d.address_name.split(" ").slice(0, 2).join(" ") : "";
    const label = (area ? `${place} (${area})` : place).slice(0, 60);
    const p = roundPoint(Number(d.y), Number(d.x));
    if (!p || seen.has(label)) continue;
    seen.add(label);
    out.push({ label, ...p });
  }
  return out.slice(0, limit);
}
