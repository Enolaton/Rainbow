import assert from "node:assert/strict";
import { test } from "node:test";
import { ADDABLE_KINDS, ITEM_KINDS, KIND_LABELS, parseItems, parseNearby, type ItemKind } from "./itinerary.ts";

const main = (id: number) => (id === 5 ? { name: "성수", lat: 37.544, lng: 127.056 } : null);
const kinds: ItemKind[] = ["restaurant", "cafe"];

test("주변 검색 응답: 이름·좌표가 맞는 것만, 도로명 주소를 먼저 쓴다", () => {
  const body = {
    documents: [
      {
        place_name: " 맛집 ",
        road_address_name: "서울 성동구 아차산로 1",
        address_name: "서울 성동구 성수동 1",
        x: "127.0561",
        y: "37.5441",
        place_url: "https://place.map.kakao.com/1",
        category_name: "음식점 > 한식 > 국밥",
        distance: "120",
      },
      { place_name: "", x: "127", y: "37" },
      { place_name: "해외", x: "10", y: "10" },
      { place_name: "주소만", address_name: "서울 중구", x: "126.98", y: "37.56", place_url: "http://evil.example/x", distance: "" },
    ],
  };
  const r = parseNearby(body);
  assert.equal(r.length, 2);
  assert.deepEqual(r[0], {
    name: "맛집",
    address: "서울 성동구 아차산로 1",
    lat: 37.544,
    lng: 127.056,
    url: "https://place.map.kakao.com/1",
    kind_label: "국밥",
    distance: 120,
  });
  assert.equal(r[1].url, null);
  assert.equal(r[1].distance, null);
  assert.deepEqual(parseNearby(null), []);
});

const item = (over: object = {}) => ({ kind: "restaurant", name: "식당", lat: 37.5, lng: 127.0, ...over });

test("일정 검증: 주 장소는 서버 목록의 이름·좌표로 채운다", () => {
  const r = parseItems(JSON.stringify([{ kind: "place", place_id: 5, name: "조작" }, item()]), main, kinds);
  assert.ok(r.ok);
  if (r.ok) {
    assert.equal(r.value[0].name, "성수");
    assert.equal(r.value[1].name, "식당");
  }
});

test("일정 검증: 잘못된 입력을 거른다", () => {
  const bad = (raw: unknown) => assert.equal(parseItems(raw, main, kinds).ok, false);
  bad(undefined);
  bad("not json");
  bad("[]");
  bad(JSON.stringify([item()])); // 첫 일정이 main 이 아님
  bad(JSON.stringify([{ kind: "place", place_id: 99 }])); // 없는 장소
  bad(JSON.stringify([{ kind: "place", place_id: 5 }, { kind: "place", place_id: 5 }])); // main 두 번
  bad(JSON.stringify([{ kind: "place", place_id: 5 }, item({ kind: "drink" })])); // 허용 목록에 없는 종류
  bad(JSON.stringify([{ kind: "place", place_id: 5 }, item({ lat: 10 })])); // 한국 밖
  bad(JSON.stringify([{ kind: "place", place_id: 5 }, item({ name: "" })]));
  bad(JSON.stringify([{ kind: "place", place_id: 5 }, ...Array.from({ length: 12 }, () => item())])); // 13곳
});

test("일정 검증: 카카오 주소가 아닌 링크는 버린다", () => {
  const r = parseItems(JSON.stringify([{ kind: "place", place_id: 5 }, item({ url: "https://evil.example/" })]), main, kinds);
  assert.ok(r.ok);
  if (r.ok) assert.equal(r.value[1].url, null);
});

test("항목 종류: 옛 값(main·lunch·dinner)은 거부하고 라벨이 모든 종류에 있다", () => {

  assert.ok(!parseItems(JSON.stringify([{ kind: "main", place_id: 5 }]), main, kinds).ok);
  assert.ok(!parseItems(JSON.stringify([{ kind: "place", place_id: 5 }, item({ kind: "lunch" })]), main, kinds).ok);
  for (const k of ITEM_KINDS) assert.ok(KIND_LABELS[k], k);
  assert.ok(ADDABLE_KINDS.every((k) => ITEM_KINDS.includes(k) && k !== "place"));
});

test("항목 종류는 DB 마이그레이션의 kind 제약과 같다", async () => {
  const { readFileSync } = await import("node:fs");
  const sql = readFileSync(new URL("../../supabase/migrations/20261209000200_outing_item_kinds.sql", import.meta.url), "utf8");
  const m = sql.match(/check \(kind in \(([^)]*)\)\)/);
  assert.ok(m);
  const dbKinds = [...m[1].matchAll(/'([a-z]+)'/g)].map((x) => x[1]).sort();
  assert.deepEqual(dbKinds, [...ITEM_KINDS].sort());
});
