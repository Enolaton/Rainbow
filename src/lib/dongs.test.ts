import assert from "node:assert/strict";
import { test } from "node:test";
import data from "./data/dongs.json" with { type: "json" };
import { dongList, findDong, sggList, sidoList, type DongTree } from "./dongs.ts";
import { inKorea } from "./outings.ts";

const tree = data as unknown as DongTree;

test("서울 성동구에서 성수1가1동을 찾는다", () => {
  assert.ok(sidoList(tree).includes("서울특별시"));
  assert.ok(sggList(tree, "서울특별시").includes("성동구"));
  assert.ok(dongList(tree, "서울특별시", "성동구").includes("성수1가1동"));
  const r = findDong(tree, "서울특별시", "성동구", "성수1가1동");
  assert.equal(r?.label, "서울특별시 성동구 성수1가1동");
  assert.ok(r && Math.abs(r.lat - 37.541) < 0.02 && Math.abs(r.lng - 127.042) < 0.02);
});

test("시와 구는 띄어서 보여 준다", () => {
  assert.ok(sggList(tree, "경기도").includes("수원시 장안구"));
  assert.equal(findDong(tree, "경기도", "수원시 장안구", "영화동")?.label, "경기도 수원시 장안구 영화동");
});

test("없는 단계는 빈 목록·null", () => {
  assert.deepEqual(sggList(tree, "없는도"), []);
  assert.deepEqual(dongList(tree, "서울특별시", "없는구"), []);
  assert.equal(findDong(tree, "서울특별시", "성동구", "없는동"), null);
});

test("시·군·구가 없는 시는 이름에 같은 말을 두 번 쓰지 않는다", () => {
  const fake: DongTree = { 세종특별자치시: { 세종특별자치시: [["고운동", 36.519, 127.236]] } };
  assert.equal(findDong(fake, "세종특별자치시", "세종특별자치시", "고운동")?.label, "세종특별자치시 고운동");
});

test("전체 데이터: 행정동 3천 곳 이상, 좌표는 한반도 안, 이름은 60자 이하, 한 구 안에 같은 동 이름 없음", () => {
  let total = 0;
  for (const sido of sidoList(tree)) {
    for (const sgg of sggList(tree, sido)) {
      const names = dongList(tree, sido, sgg);
      assert.equal(new Set(names).size, names.length, `${sido} ${sgg}`);
      for (const name of names) {
        const r = findDong(tree, sido, sgg, name);
        assert.ok(r && inKorea(r.lat, r.lng), `${sido} ${sgg} ${name}`);
        assert.ok(r.label.length <= 60, r.label);
        total++;
      }
    }
  }
  assert.ok(total >= 3000, String(total));
});
