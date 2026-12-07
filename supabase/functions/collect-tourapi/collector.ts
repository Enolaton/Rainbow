// TourAPI 서울 행사(축제·공연·행사)를 받아 events 에 저장한다.
// 한 번에 100건씩 페이지를 넘기며, 이미 끝난 행사와 형식이 잘못된 행은 건너뛴다.
// 네트워크·DB 접근은 deps 로 주입받는다 → Node 테스트에서 가짜로 바꿔 끼울 수 있다.

import { nearestArea, type PlaceGeo, type SavedEvent } from "../_shared/events.ts";
import { toRow, type Item, type Page } from "./parse.ts";

export type { PlaceGeo, SavedEvent };

export interface CollectTourDeps {
  /** 시작일 from(YYYYMMDD) 이후 진행하는 행사 한 페이지. 오류는 throw. */
  fetchPage(from: string, page: number, size: number): Promise<Page>;
  loadPlaces(): Promise<PlaceGeo[]>;
  saveRows(rows: SavedEvent[]): Promise<void>;
  today(): string;
  now(): Date;
}

export interface CollectTourOptions {
  pageSize?: number;
  retries?: number;
  maxDistanceM?: number;
}

export interface CollectTourResult {
  apiTotal: number;
  fetched: number;
  ended: number;
  invalid: number;
  saved: number;
  linked: number;
  failedPages: { page: number; error: string }[];
}

export async function collectTourApi(
  deps: CollectTourDeps,
  { pageSize = 100, retries = 1, maxDistanceM = 1500 }: CollectTourOptions = {},
): Promise<CollectTourResult> {
  const today = deps.today();
  const r: CollectTourResult = { apiTotal: 0, fetched: 0, ended: 0, invalid: 0, saved: 0, linked: 0, failedPages: [] };
  const rows = new Map<string, NonNullable<ReturnType<typeof toRow>>>();

  // 아직 끝나지 않은 행사만 받는다. 오늘 이전에 시작한 행사도 오늘까지 이어지면 포함해야 하므로 1년 전부터 요청한다.
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCFullYear(d.getUTCFullYear() - 1);
  const from = d.toISOString().slice(0, 10).replaceAll("-", "");

  for (let page = 1; page <= 50; page++) {
    let result: Page | null = null;
    let err = "";
    for (let i = 0; i <= retries && !result; i++) {
      try {
        result = await deps.fetchPage(from, page, pageSize);
      } catch (e) {
        err = e instanceof Error ? e.message : String(e);
      }
    }
    if (!result) {
      r.failedPages.push({ page, error: err });
      break;
    }
    r.apiTotal = result.totalCount;
    r.fetched += result.items.length;
    for (const it of result.items as Item[]) {
      const row = toRow(it);
      if (!row) r.invalid++;
      else if (row.end_date < today) r.ended++;
      else rows.set(row.source_id, row);
    }
    if (result.items.length < pageSize || page * pageSize >= result.totalCount) break;
  }

  if (rows.size === 0) return r;
  const places = (await deps.loadPlaces()).filter((p) => p.lat !== null && p.lng !== null);
  const seenAt = deps.now().toISOString();
  const saved: SavedEvent[] = [...rows.values()].map((e) => ({ ...e, area_cd: nearestArea(e, places, maxDistanceM), last_seen_at: seenAt }));
  r.linked = saved.filter((e) => e.area_cd !== null).length;
  await deps.saveRows(saved);
  r.saved = saved.length;
  return r;
}
