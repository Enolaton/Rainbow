// 장소 목록을 돌며 citydata 를 호출하고 snapshots 행을 만든다.
// 네트워크·DB 접근은 deps 로 주입받는다 → Node 테스트에서 가짜로 바꿔 끼울 수 있다.

import { CityDataError, parseCityData, type SnapshotFields } from "./parse.ts";

export interface Place {
  id: number;
  area_cd: string;
}

export interface SnapshotRow extends SnapshotFields {
  place_id: number;
  collected_at: string;
  raw: null;
}

export interface CollectDeps {
  /** 장소 1곳의 응답 XML. 네트워크 오류는 throw. */
  fetchXml(areaCd: string): Promise<string>;
  /** 한 번에 저장. (place_id, collected_at) 중복은 무시해야 한다. */
  saveRows(rows: SnapshotRow[]): Promise<void>;
  now(): Date;
}

export interface CollectOptions {
  /** 동시 호출 수. 서울시 API 부담과 Edge Function 제한 시간을 함께 고려한 값. */
  concurrency?: number;
  /** 첫 시도 외 재시도 횟수. 형식 오류·없는 장소는 재시도해도 같으므로 네트워크 오류에만 쓴다. */
  retries?: number;
}

export interface CollectResult {
  collectedAt: string;
  total: number;
  saved: number;
  failed: { area_cd: string; error: string }[];
}

export async function collect(
  places: Place[],
  deps: CollectDeps,
  { concurrency = 5, retries = 1 }: CollectOptions = {},
): Promise<CollectResult> {
  // 한 회차의 모든 행이 같은 시각을 쓴다. unique(place_id, collected_at) 덕에 같은 회차를 다시 실행해도 중복되지 않는다.
  const collectedAt = deps.now().toISOString();
  const rows: SnapshotRow[] = [];
  const failed: CollectResult["failed"] = [];

  async function one(place: Place): Promise<void> {
    let xml: string | undefined;
    let lastError: unknown;
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        xml = await deps.fetchXml(place.area_cd);
        lastError = undefined;
        break;
      } catch (e) {
        lastError = e;
      }
    }
    if (xml === undefined) {
      failed.push({ area_cd: place.area_cd, error: message(lastError) });
      return;
    }
    try {
      const parsed = parseCityData(xml);
      // 샘플 키는 어떤 요청에도 POI009 를 돌려준다. 다른 장소의 데이터가 섞여 들어가지 않게 막는다.
      if (parsed.areaCd !== place.area_cd) {
        throw new CityDataError("AREA_MISMATCH", `요청 ${place.area_cd} ≠ 응답 ${parsed.areaCd}`);
      }
      rows.push({ place_id: place.id, collected_at: collectedAt, ...parsed.snapshot, raw: null });
    } catch (e) {
      failed.push({ area_cd: place.area_cd, error: message(e) });
    }
  }

  const queue = [...places];
  const workers = Array.from({ length: Math.max(1, Math.min(concurrency, queue.length)) }, async () => {
    for (let p = queue.shift(); p; p = queue.shift()) await one(p);
  });
  await Promise.all(workers);

  if (rows.length > 0) await deps.saveRows(rows);
  return { collectedAt, total: places.length, saved: rows.length, failed };
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
