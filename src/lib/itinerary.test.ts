import assert from "node:assert/strict";
import { test } from "node:test";
import { acceptsKind, ADDABLE_KINDS, ITEM_KINDS, KIND_CATEGORY, KIND_LABELS, NEARBY_CATEGORIES, parseCategory, parseNearby, pickDeck, likesNeeded, reactErrorMessage, DECK_SIZE, REACTIONS, type Nearby } from "./itinerary.ts";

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

const near = (name: string, group: string, i = 0): Nearby => ({
  name,
  address: "서울",
  lat: 37.5 + i * 0.001,
  lng: 127,
  url: `https://place.map.kakao.com/${i + 1}`,
  kind_label: group,
  group,
});

test("카드 묶음: 처음 3장은 서로 다른 분류로, 나머지는 가까운 순으로 채우고 10장까지만", () => {
  const list = [
    near("한식1", "한식", 0),
    near("한식2", "한식", 1),
    near("일식1", "일식", 2),
    near("분식1", "분식", 3),
    ...Array.from({ length: 12 }, (_, i) => near(`기타${i}`, "한식", 4 + i)),
  ];
  const deck = pickDeck(list, "신촌·이대역");
  assert.equal(deck.length, DECK_SIZE);
  assert.deepEqual(deck.slice(0, 3).map((c) => c.grp), ["한식", "일식", "분식"]);
  assert.deepEqual(deck.slice(0, 3).map((c) => c.name), ["한식1", "일식1", "분식1"]);
  assert.equal(deck[3].name, "한식2"); // 나머지는 가까운 순
  assert.ok(deck.slice(0, 3).every((c) => c.reason.includes("여러 종류")));
  assert.ok(deck.slice(3).every((c) => c.reason.startsWith("신촌·이대역에서")));
  assert.equal(new Set(deck.map((c) => c.name)).size, deck.length); // 같은 곳이 두 번 나오지 않는다
});

test("카드 묶음: 후보가 적으면 있는 만큼, 분류가 없으면 탐색 없이 가까운 순", () => {
  assert.equal(pickDeck([], "기준").length, 0);
  const deck = pickDeck([near("가", "", 0), near("나", "", 1)], "기준");
  assert.deepEqual(deck.map((c) => c.name), ["가", "나"]);
  assert.equal(deck[0].grp, null);
  assert.ok(deck.every((c) => c.reason.startsWith("기준에서")));
});

test("최소 기준은 투표자의 절반 이상이다", () => {
  assert.deepEqual([1, 2, 3, 4, 5, 8].map(likesNeeded), [1, 1, 2, 2, 3, 4]);
});

test("반응 종류는 DB 의 item_reactions 제약과 같다", async () => {
  const { readFileSync } = await import("node:fs");
  const sql = readFileSync(new URL("../../supabase/migrations/20261210000200_item_cards.sql", import.meta.url), "utf8");
  const m = sql.match(/reaction in \(([^)]*)\)/);
  assert.ok(m, "반응 제약을 찾지 못했어요");
  assert.deepEqual([...m![1].matchAll(/'(\w+)'/g)].map((x) => x[1]).sort(), [...REACTIONS].sort());
  // 카드로 열 수 있는 종류(ADDABLE_KINDS)는 open_outing_item 이 받는 종류에 모두 들어 있다
  const open = sql.match(/p_kind not in \(([^)]*)\)/);
  assert.ok(open, "열 수 있는 종류 목록을 찾지 못했어요");
  const allowed = [...open![1].matchAll(/'(\w+)'/g)].map((x) => x[1]);
  for (const k of ADDABLE_KINDS) assert.ok(allowed.includes(k), k);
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

test("reactErrorMessage: DB 가 사용자용 문구로 던진 오류는 그대로 보여 준다", () => {
  assert.equal(reactErrorMessage({ code: "P0001", message: "이미 정해졌거나 닫힌 항목이에요." }), "이미 정해졌거나 닫힌 항목이에요.");
  assert.equal(reactErrorMessage({ code: "P0002", message: "반응할 수 있는 카드가 아닙니다." }), "반응할 수 있는 카드가 아닙니다.");
});

test("reactErrorMessage: 로그인이 풀린 경우는 다시 로그인을 안내한다", () => {
  assert.match(reactErrorMessage({ code: "28000", message: "x" }), /다시 로그인/);
});

test("reactErrorMessage: 그 밖의 오류는 내부 내용을 숨긴다", () => {
  const m = reactErrorMessage({ code: "42501", message: "permission denied for table item_reactions" });
  assert.doesNotMatch(m, /permission|item_reactions/);
  assert.match(m, /저장하지 못했어요/);
  assert.match(reactErrorMessage({}), /저장하지 못했어요/);
});
