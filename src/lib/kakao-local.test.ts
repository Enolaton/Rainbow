import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import { searchNearby } from "./kakao-local.ts";

type Doc = { place_name: string; x: string; y: string; category_name: string; address_name: string; place_url: string };
const doc = (n: number): Doc => ({
  place_name: `가게${n}`,
  x: "126.94",
  y: "37.55",
  category_name: "음식점 > 한식",
  address_name: "서울",
  place_url: `http://place.map.kakao.com/${n}`,
});

const realFetch = globalThis.fetch;
const realKey = process.env.KAKAO_REST_API_KEY;
let pages: number[] = [];

/** 쪽마다 15개씩 주고, endAt 쪽에서 끝났다고 알린다. failPage 쪽은 오류를 낸다. */
function mockKakao(endAt: number, failPage = 0) {
  globalThis.fetch = (async (input: string | URL | Request) => {
    const page = Number(new URL(String(input)).searchParams.get("page"));
    pages.push(page);
    if (page === failPage) return new Response("{}", { status: 500 });
    const documents = Array.from({ length: 15 }, (_, i) => doc((page - 1) * 15 + i + 1));
    return new Response(JSON.stringify({ documents, meta: { is_end: page >= endAt } }), { status: 200 });
  }) as typeof fetch;
}

describe("searchNearby", () => {
  beforeEach(() => {
    process.env.KAKAO_REST_API_KEY = "test-key";
    pages = [];
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
    if (realKey === undefined) delete process.env.KAKAO_REST_API_KEY;
    else process.env.KAKAO_REST_API_KEY = realKey;
  });

  test("첫 쪽이 끝이면 더 부르지 않는다", async () => {
    mockKakao(1);
    const r = await searchNearby({ lat: 37.55, lng: 126.94 }, "FD6", () => true, 30);
    assert.deepEqual(pages, [1]);
    assert.equal(r?.length, 15);
  });

  test("첫 쪽만으로 충분하면 나머지를 부르지 않는다", async () => {
    mockKakao(3);
    const r = await searchNearby({ lat: 37.55, lng: 126.94 }, "FD6", () => true, 10);
    assert.deepEqual(pages, [1]);
    assert.equal(r?.length, 10);
  });

  test("모자라면 2·3쪽을 함께 받고, 결과는 쪽 순서 그대로다", async () => {
    mockKakao(3);
    const r = await searchNearby({ lat: 37.55, lng: 126.94 }, "FD6", () => true, 40);
    assert.deepEqual(pages.slice().sort(), [1, 2, 3]);
    assert.equal(pages[0], 1);
    assert.equal(r?.length, 40);
    assert.deepEqual(r?.slice(0, 3).map((n) => n.name), ["가게1", "가게2", "가게3"]);
    assert.equal(r?.[15].name, "가게16");
    assert.equal(r?.[30].name, "가게31");
  });

  test("2쪽이 끝이면 3쪽 결과는 쓰지 않는다", async () => {
    mockKakao(2);
    const r = await searchNearby({ lat: 37.55, lng: 126.94 }, "FD6", () => true, 45);
    assert.equal(r?.length, 30);
  });

  test("뒤쪽이 실패하면 거기까지 받은 것만 돌려준다", async () => {
    mockKakao(3, 3);
    const r = await searchNearby({ lat: 37.55, lng: 126.94 }, "FD6", () => true, 45);
    assert.equal(r?.length, 30);
  });

  test("첫 쪽이 실패하면 null 이다", async () => {
    mockKakao(3, 1);
    assert.equal(await searchNearby({ lat: 37.55, lng: 126.94 }, "FD6", () => true, 30), null);
  });

  test("거르는 조건을 통과한 것만 모으고 같은 가게는 한 번만 담는다", async () => {
    mockKakao(1);
    const r = await searchNearby({ lat: 37.55, lng: 126.94 }, "FD6", (n) => n.name !== "가게2");
    assert.equal(r?.some((n) => n.name === "가게2"), false);
    assert.equal(new Set(r?.map((n) => n.name)).size, r?.length);
  });
});
