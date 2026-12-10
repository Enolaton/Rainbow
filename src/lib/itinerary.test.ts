import assert from "node:assert/strict";
import { test } from "node:test";
import { acceptsKind, ADDABLE_KINDS, ITEM_KINDS, KIND_CATEGORY, KIND_LABELS, NEARBY_CATEGORIES, parseCategory, parseNearby, parseNewItem } from "./itinerary.ts";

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
    kind_label: "한식 · 국밥",
    group: "한식",
  });
  assert.equal(r[1].url, null);
  assert.equal(r[1].kind_label, "");
  assert.deepEqual(parseNearby(null), []);
});

const item = (over: object = {}) => JSON.stringify({ kind: "restaurant", name: "식당", lat: 37.5, lng: 127.0, ...over });

test("새 항목 검증: 검색 결과에서 고른 값을 다듬어 받는다", () => {
  const r = parseNewItem(item({ name: " 식당 ", address: " 서울 용산구 1 ", url: "https://place.map.kakao.com/9" }));
  assert.ok(r.ok);
  if (r.ok) assert.deepEqual(r.value, { kind: "restaurant", name: "식당", address: "서울 용산구 1", lat: 37.5, lng: 127, url: "https://place.map.kakao.com/9" });
});

test("새 항목 검증: 잘못된 입력을 거른다", () => {
  const bad = (raw: unknown) => assert.equal(parseNewItem(raw).ok, false);
  bad(undefined);
  bad("not json");
  bad("[]");
  bad("null");
  bad(item({ kind: "place" })); // 첫 장소는 따로 확정한다
  bad(item({ kind: "lunch" })); // 옛 종류
  bad(item({ kind: "park" })); // 아직 담을 수 없는 종류(카드 단계에서 연다)
  bad(item({ lat: 10 })); // 한국 밖
  bad(item({ name: "" }));
  bad(item({ name: "가".repeat(61) }));
});

test("새 항목 검증: 카카오 주소가 아닌 링크는 버린다", () => {
  const r = parseNewItem(item({ url: "https://evil.example/" }));
  assert.ok(r.ok);
  if (r.ok) assert.equal(r.value.url, null);
});

test("항목 종류: 라벨이 모든 종류에 있고, 담을 수 있는 종류는 모두 검색 분류가 있다", () => {
  for (const k of ITEM_KINDS) assert.ok(KIND_LABELS[k], k);
  assert.ok(ADDABLE_KINDS.every((k) => ITEM_KINDS.includes(k) && k !== "place"));
  for (const k of ADDABLE_KINDS) assert.ok(KIND_CATEGORY[k] && NEARBY_CATEGORIES.includes(KIND_CATEGORY[k]!), k);
});

test("항목 종류는 DB 마이그레이션의 kind 제약과 같다", async () => {
  const { readFileSync } = await import("node:fs");
  const sql = readFileSync(new URL("../../supabase/migrations/20261209000200_outing_item_kinds.sql", import.meta.url), "utf8");
  const m = sql.match(/check \(kind in \(([^)]*)\)\)/);
  assert.ok(m);
  const dbKinds = [...m[1].matchAll(/'([a-z]+)'/g)].map((x) => x[1]).sort();
  assert.deepEqual(dbKinds, [...ITEM_KINDS].sort());
});

test("담을 수 있는 종류는 add_outing_item 이 받는 종류의 부분집합이다", async () => {
  const { readFileSync } = await import("node:fs");
  const sql = readFileSync(new URL("../../supabase/migrations/20261210000100_outing_items_flow.sql", import.meta.url), "utf8");
  const m = sql.match(/p_kind not in \(([^)]*)\)/);
  assert.ok(m);
  const dbKinds = [...m[1].matchAll(/'([a-z]+)'/g)].map((x) => x[1]);
  for (const k of ADDABLE_KINDS) assert.ok(dbKinds.includes(k), k);
  assert.ok(!dbKinds.includes("place"));
});

test("분류 문구: 큰 분류를 먼저 보여 주고, 3단계는 음식 종류를 나누는 분류에서만 붙인다", () => {
  const c = (s: unknown) => parseCategory(s);
  assert.deepEqual(c("음식점 > 한식 > 곰탕"), { group: "한식", label: "한식 · 곰탕" });
  assert.deepEqual(c("음식점 > 일식 > 참치회"), { group: "일식", label: "일식 · 참치회" });
  assert.deepEqual(c("음식점 > 한식 > 육류,고기 > 불고기,두루치기"), { group: "한식", label: "한식 · 육류,고기" });
  assert.deepEqual(c("음식점 > 분식 > 떡볶이 > 청년다방"), { group: "분식", label: "분식" }); // 가게 이름은 보여 주지 않는다
  assert.deepEqual(c("음식점 > 술집 > 오뎅바 > 투다리"), { group: "술집", label: "술집" });
  assert.deepEqual(c("음식점 > 샐러드"), { group: "샐러드", label: "샐러드" });
  assert.deepEqual(c("음식점 > 한식"), { group: "한식", label: "한식" });
  assert.deepEqual(c(undefined), { group: "", label: "" });
});

test("종류별 후보 거르기: 식당에서 술집·간식 등을 빼고, 술은 술집만, 카페는 카페·간식만", () => {
  for (const g of ["한식", "일식", "양식", "중식", "분식", "치킨", "샐러드", "도시락"]) assert.ok(acceptsKind("restaurant", g), g);
  for (const g of ["술집", "간식", "카페", "구내식당", "식품판매", "기사식당", ""]) assert.ok(!acceptsKind("restaurant", g), g);
  assert.ok(acceptsKind("drink", "술집"));
  assert.ok(!acceptsKind("drink", "한식"));
  assert.ok(acceptsKind("cafe", "카페") && acceptsKind("cafe", "간식"));
  assert.ok(!acceptsKind("cafe", "유아") && !acceptsKind("cafe", ""));
});

test("parseNearby: 카카오가 http 로 준 장소 링크를 https 로 바꿔 받고, 다른 주소는 버린다", () => {
  const doc = (place_url: string) => ({
    documents: [{ place_name: "가게", category_name: "음식점 > 카페", x: "126.94", y: "37.557", road_address_name: "서울 어딘가", address_name: "", place_url }],
  });
  assert.equal(parseNearby(doc("http://place.map.kakao.com/123"))[0].url, "https://place.map.kakao.com/123");
  assert.equal(parseNearby(doc("https://place.map.kakao.com/123"))[0].url, "https://place.map.kakao.com/123");
  assert.equal(parseNearby(doc("http://evil.example.com/123"))[0].url, null);
});
