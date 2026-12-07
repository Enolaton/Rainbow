// KOPIS 공연 목록을 받아 events 에 저장한다. 서울 지역 공연을 대상으로 한다.
// 목록에는 좌표·가격·시간이 없어서, 처음 보는 공연만 상세와 공연장 좌표를 추가로 조회한다.
// 이미 좌표까지 채워 둔 공연은 제목·기간 같은 목록 정보만 갱신해 호출 수를 줄인다.
// 네트워크·DB 접근은 deps 로 주입받는다 → Node 테스트에서 가짜로 바꿔 끼울 수 있다.

import { nearestArea, type PlaceGeo, type SavedEvent } from "../_shared/events.ts";
import { detailOf, toBaseRow, venueCoords, type Detail, type Fields } from "./parse.ts";

export type { PlaceGeo, SavedEvent };

/** 이미 저장된 공연. lat 이 있으면 상세·좌표까지 채워진 것으로 본다. */
export interface KnownEvent {
  lat: number | null;
}

/** 목록 정보만 갱신할 때 저장하는 열. 상세에서 채운 열은 건드리지 않는다. */
export type RefreshRow = Pick<
  SavedEvent,
  "source" | "source_id" | "title" | "category" | "venue" | "start_date" | "end_date" | "url" | "image_url" | "last_seen_at"
>;

export interface CollectKopisDeps {
  /** 기간 [from, to](YYYYMMDD) 안의 공연 목록 한 페이지(최대 100건). 오류는 throw. */
  fetchList(from: string, to: string, page: number): Promise<Fields[]>;
  fetchDetail(performanceId: string): Promise<Fields | null>;
  fetchVenue(venueId: string): Promise<Fields | null>;
  loadPlaces(): Promise<PlaceGeo[]>;
  /** 저장된 KOPIS 공연: source_id → 정보 */
  loadKnown(): Promise<Map<string, KnownEvent>>;
  /** 새 공연과 상세를 다시 채운 공연. (source, source_id) 가 같으면 갱신해야 한다. */
  saveFull(rows: SavedEvent[]): Promise<void>;
  /** 이미 채워 둔 공연의 목록 정보와 last_seen_at 갱신. */
  saveRefresh(rows: RefreshRow[]): Promise<void>;
  /** 호출 사이 대기. KOPIS 는 요청이 몰리면 HTTP 400 으로 거부한다(2026-12-07 확인: 동시 8개 82%, 순차 호출 0%). */
  sleep(ms: number): Promise<void>;
  /** 오늘(KST) 날짜 YYYY-MM-DD. */
  today(): string;
  now(): Date;
}

export interface CollectKopisOptions {
  /** 오늘부터 며칠 뒤까지 시작하는·진행 중인 공연을 받을지 */
  horizonDays?: number;
  concurrency?: number;
  /** 실패했을 때 다시 시도하는 횟수. 시도마다 backoffMs 씩 더 기다린다. */
  retries?: number;
  backoffMs?: number;
  /** 호출 하나가 끝난 뒤 쉬는 시간 */
  paceMs?: number;
  maxDistanceM?: number;
  /** 한 번에 상세를 조회할 새 공연의 최대 수(Edge Function 제한 시간 보호). 나머지는 다음 실행에서 이어 채운다. 호출 속도가 초당 3~6건이라 250건이면 약 1분이다. */
  maxDetails?: number;
}

export interface CollectKopisResult {
  listed: number;
  unique: number;
  invalid: number;
  newEvents: number;
  detailed: number;
  detailFailed: number;
  venueCalls: number;
  venueFailed: number;
  saved: number;
  refreshed: number;
  linked: number;
  failedPages: { page: number; error: string }[];
}

const ymd = (iso: string) => iso.replaceAll("-", "");

function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export async function collectKopis(
  deps: CollectKopisDeps,
  { horizonDays = 90, concurrency = 2, retries = 3, backoffMs = 400, paceMs = 120, maxDistanceM = 1500, maxDetails = 250 }: CollectKopisOptions = {},
): Promise<CollectKopisResult> {
  const today = deps.today();
  const seenAt = deps.now().toISOString();
  const r: CollectKopisResult = {
    listed: 0, unique: 0, invalid: 0, newEvents: 0, detailed: 0, detailFailed: 0,
    venueCalls: 0, venueFailed: 0, saved: 0, refreshed: 0, linked: 0, failedPages: [],
  };

  async function retry<T>(fn: () => Promise<T>): Promise<T> {
    let last: unknown;
    for (let i = 0; i <= retries; i++) {
      if (i > 0) await deps.sleep(backoffMs * i);
      try {
        const v = await fn();
        await deps.sleep(paceMs);
        return v;
      } catch (e) {
        last = e;
      }
    }
    throw last;
  }

  // 1) 목록: 100건보다 적게 올 때까지 페이지를 넘긴다.
  const base = new Map<string, NonNullable<ReturnType<typeof toBaseRow>>>();
  const from = ymd(today);
  const to = ymd(addDays(today, horizonDays));
  for (let page = 1; page <= 50; page++) {
    let items: Fields[];
    try {
      items = await retry(() => deps.fetchList(from, to, page));
    } catch (e) {
      r.failedPages.push({ page, error: e instanceof Error ? e.message : String(e) });
      break; // 한 페이지가 막히면 뒤 페이지도 의미가 없으니 받은 만큼만 처리한다.
    }
    r.listed += items.length;
    for (const f of items) {
      const row = toBaseRow(f);
      if (!row) r.invalid++;
      else if (row.end_date >= today) base.set(row.source_id, row);
    }
    if (items.length < 100) break;
  }
  r.unique = base.size;
  if (base.size === 0) return r;

  // 2) 이미 채워 둔 공연과 새 공연을 가른다.
  const known = await deps.loadKnown();
  const needDetail: string[] = [];
  const refresh: RefreshRow[] = [];
  for (const row of base.values()) {
    const k = known.get(row.source_id);
    if (k && k.lat !== null) {
      refresh.push({
        source: row.source, source_id: row.source_id, title: row.title, category: row.category, venue: row.venue,
        start_date: row.start_date, end_date: row.end_date, url: row.url, image_url: row.image_url, last_seen_at: seenAt,
      });
    } else {
      needDetail.push(row.source_id);
      if (!k) r.newEvents++;
    }
  }

  // 3) 새 공연: 상세 → 공연장 좌표. 공연장은 한 번만 조회한다.
  const toFill = needDetail.slice(0, maxDetails);
  const details = new Map<string, Detail>();
  const venueCache = new Map<string, Promise<{ lat: number; lng: number } | null>>();

  async function fill(id: string): Promise<void> {
    let detail: Detail | null = null;
    try {
      const f = await retry(() => deps.fetchDetail(id));
      detail = f ? detailOf(f) : null;
    } catch {
      detail = null;
    }
    if (!detail) {
      r.detailFailed++;
      return;
    }
    r.detailed++;
    details.set(id, detail);
    const vid = detail.venueId;
    if (vid && !venueCache.has(vid)) {
      r.venueCalls++;
      venueCache.set(
        vid,
        retry(() => deps.fetchVenue(vid)).then((f) => (f ? venueCoords(f) : null)).catch(() => null),
      );
    }
  }

  const queue = [...toFill];
  await Promise.all(
    Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
      for (let id = queue.shift(); id !== undefined; id = queue.shift()) await fill(id);
    }),
  );

  const places = (await deps.loadPlaces()).filter((p) => p.lat !== null && p.lng !== null);
  const full: SavedEvent[] = [];
  for (const id of needDetail) {
    const row = base.get(id)!;
    const d = details.get(id);
    const coords = d?.venueId ? await venueCache.get(d.venueId) : null;
    if (d?.venueId && !coords) r.venueFailed++;
    full.push({
      ...row,
      time_text: d?.time_text ?? null,
      price_text: d?.price_text ?? null,
      target_audience: d?.target_audience ?? null,
      is_free: d?.is_free ?? null,
      lat: coords?.lat ?? null,
      lng: coords?.lng ?? null,
      area_cd: coords ? nearestArea(coords, places, maxDistanceM) : null,
      last_seen_at: seenAt,
    });
  }
  r.linked = full.filter((e) => e.area_cd !== null).length;

  // 4) 저장. 좌표를 못 구한 공연도 일단 저장해 두면 다음 실행에서 상세를 다시 시도한다(lat 이 비어 있으므로).
  if (full.length > 0) await deps.saveFull(full);
  if (refresh.length > 0) await deps.saveRefresh(refresh);
  r.saved = full.length;
  r.refreshed = refresh.length;
  return r;
}
