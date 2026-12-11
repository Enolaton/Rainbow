import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseCategoryLabel } from "./category-color.ts";

describe("parseCategoryLabel", () => {
  it("큰 분류와 세부 분류를 나눈다", () => {
    assert.deepEqual(parseCategoryLabel("한식 · 곰탕"), { group: "한식", detail: "곰탕", hue: "coral" });
    assert.deepEqual(parseCategoryLabel("일식 · 참치회"), { group: "일식", detail: "참치회", hue: "blue" });
  });
  it("세부 분류가 없으면 큰 분류만 낸다", () => {
    assert.deepEqual(parseCategoryLabel("카페"), { group: "카페", detail: "", hue: "teal" });
  });
  it("알 수 없는 분류는 회색, 비어 있으면 null", () => {
    assert.equal(parseCategoryLabel("기타 · 무언가")?.hue, "gray");
    assert.equal(parseCategoryLabel(null), null);
    assert.equal(parseCategoryLabel("  "), null);
  });
  it("세부 분류에 구분자가 더 있어도 이어 붙인다", () => {
    assert.equal(parseCategoryLabel("분식 · 떡볶이 · 청년다방")?.detail, "떡볶이 · 청년다방");
  });
});
