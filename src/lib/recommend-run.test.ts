import assert from "node:assert/strict";
import { test } from "node:test";
import { eventsNear } from "./recommend-run.ts";

type Row = { title: string; category: string | null; venue: string | null; is_free: boolean | null; url: string | null; area_cd: string; start_date: string; end_date: string };

/** supabase 쿼리 빌더 흉내: 체인을 그대로 이어 주다가 await 하면 rows 를 돌려준다. */
function fakeDb(rows: Row[] | null, calls: string[] = []) {
  const q: Record<string, unknown> = {
    select: () => q,
    in: (c: string) => (calls.push(`in:${c}`), q),
    eq: (c: string, v: unknown) => (calls.push(`eq:${c}=${String(v)}`), q),
    is: (c: string, v: unknown) => (calls.push(`is:${c}=${String(v)}`), q),
    lte: () => q,
    gte: () => q,
    then: (res: (v: unknown) => void) => res(rows ? { data: rows, error: null } : { data: null, error: { message: "x" } }),
  };
  return { from: () => q } as never;
}

const ev = (title: string, start: string, end: string, area = "POI1"): Row => ({
  title, category: "전시", venue: null, is_free: null, url: null, area_cd: area, start_date: start, end_date: end,
});

test("기간이 짧은 행사를 앞에 두고 장소마다 3개까지만 담는다", async () => {
  const rows = [
    ev("상설전", "2026-01-01", "2026-12-31"),
    ev("하루 공연", "2026-12-07", "2026-12-07"),
    ev("한 달 전시", "2026-12-01", "2026-12-31"),
    ev("주말 축제", "2026-12-06", "2026-12-08"),
    ev("다른 장소", "2026-12-07", "2026-12-07", "POI2"),
  ];
  const out = await eventsNear(fakeDb(rows), "2026-12-07", [
    { place_id: 1, area_cd: "POI1" },
    { place_id: 2, area_cd: "POI2" },
    { place_id: 3, area_cd: null },
  ]);
  assert.deepEqual(out[1].map((e) => e.title), ["하루 공연", "주말 축제", "한 달 전시"]);
  assert.deepEqual(out[2].map((e) => e.title), ["다른 장소"]);
  assert.equal(out[3], undefined);
});

test("공개된 행사만, 다른 출처와 겹쳐 가려진 행사는 빼고 조회한다", async () => {
  const calls: string[] = [];
  await eventsNear(fakeDb([], calls), "2026-12-07", [{ place_id: 1, area_cd: "POI1" }]);
  assert.ok(calls.includes("eq:is_published=true"));
  assert.ok(calls.includes("is:duplicate_of=null"));
});

test("조회에 실패해도 빈 결과를 돌려준다", async () => {
  assert.deepEqual(await eventsNear(fakeDb(null), "2026-12-07", [{ place_id: 1, area_cd: "POI1" }]), {});
  assert.deepEqual(await eventsNear(fakeDb([]), "2026-12-07", [{ place_id: 1, area_cd: null }]), {});
});
