import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { collect, type CollectDeps, type SnapshotRow } from "./collector.ts";

const poi009 = readFileSync(new URL("./fixtures/poi009.xml", import.meta.url), "utf8");
const forArea = (cd: string) => poi009.replace(/POI009/g, cd);

function makeDeps(fetchXml: CollectDeps["fetchXml"]) {
  const saved: SnapshotRow[][] = [];
  const deps: CollectDeps = {
    fetchXml,
    saveRows: async (rows) => void saved.push(rows),
    now: () => new Date("2026-12-04T02:00:00Z"),
  };
  return { deps, saved };
}

test("성공한 장소는 같은 collected_at 으로 한 번에 저장한다", async () => {
  const { deps, saved } = makeDeps(async (cd) => forArea(cd));
  const r = await collect(
    [{ id: 1, area_cd: "POI001" }, { id: 2, area_cd: "POI002" }],
    deps,
  );
  assert.equal(r.saved, 2);
  assert.deepEqual(r.failed, []);
  assert.equal(saved.length, 1);
  assert.deepEqual(saved[0].map((x) => x.place_id).sort(), [1, 2]);
  assert.ok(saved[0].every((x) => x.collected_at === "2026-12-04T02:00:00.000Z" && x.raw === null));
});

test("일부 실패해도 나머지는 저장하고 실패를 보고한다", async () => {
  const { deps, saved } = makeDeps(async (cd) => {
    if (cd === "POI002") throw new Error("timeout");
    return forArea(cd);
  });
  const r = await collect(
    [{ id: 1, area_cd: "POI001" }, { id: 2, area_cd: "POI002" }],
    deps,
    { retries: 0 },
  );
  assert.equal(r.saved, 1);
  assert.equal(r.failed.length, 1);
  assert.equal(r.failed[0].area_cd, "POI002");
  assert.equal(saved[0].length, 1);
});

test("네트워크 오류는 재시도한다", async () => {
  let calls = 0;
  const { deps } = makeDeps(async (cd) => {
    if (++calls === 1) throw new Error("reset");
    return forArea(cd);
  });
  const r = await collect([{ id: 1, area_cd: "POI001" }], deps, { retries: 1 });
  assert.equal(calls, 2);
  assert.equal(r.saved, 1);
});

test("응답의 AREA_CD 가 요청과 다르면 저장하지 않는다", async () => {
  const { deps, saved } = makeDeps(async () => poi009); // 샘플 키처럼 항상 POI009
  const r = await collect([{ id: 5, area_cd: "POI005" }], deps);
  assert.equal(r.saved, 0);
  assert.match(r.failed[0].error, /AREA_MISMATCH/);
  assert.equal(saved.length, 0);
});

test("citydata 오류 응답은 재시도 없이 실패 처리한다", async () => {
  let calls = 0;
  const { deps } = makeDeps(async () => {
    calls++;
    return "<RESULT><RESULT.CODE>INFO-200</RESULT.CODE><RESULT.MESSAGE>없음</RESULT.MESSAGE></RESULT>";
  });
  const r = await collect([{ id: 1, area_cd: "POI001" }], deps, { retries: 2 });
  assert.equal(calls, 1);
  assert.match(r.failed[0].error, /INFO-200/);
});

test("장소가 없으면 아무것도 저장하지 않는다", async () => {
  const { deps, saved } = makeDeps(async (cd) => forArea(cd));
  const r = await collect([], deps);
  assert.deepEqual([r.total, r.saved], [0, 0]);
  assert.equal(saved.length, 0);
});
