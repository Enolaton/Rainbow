import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addDays,
  budgetLabel,
  isUuid,
  moodLabel,
  parseConditionForm,
  parseRequestForm,
  todayKst,
} from "./outings.ts";

function form(entries: Record<string, string | string[]>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(entries)) for (const x of Array.isArray(v) ? v : [v]) f.append(k, x);
  return f;
}

// 2026-12-06 15:30 UTC = 2026-12-07 00:30 KST
const NOW = new Date("2026-12-06T15:30:00Z");
const A = "11111111-1111-1111-1111-111111111111";
const B = "22222222-2222-2222-2222-222222222222";
const C = "33333333-3333-3333-3333-333333333333";
const OUTSIDER = "99999999-9999-9999-9999-999999999999";

test("오늘은 한국 시간 기준이다", () => {
  assert.equal(todayKst(NOW), "2026-12-07");
  assert.equal(todayKst(new Date("2026-12-06T14:59:59Z")), "2026-12-06");
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
});

test("요청: 정상 입력이면 만든 사람이 항상 포함되고 중복이 없다", () => {
  const r = parseRequestForm(
    form({ target_date: "2026-12-12", guest_count: "1", member_ids: [B, B] }),
    [A, B, C],
    A,
    8,
    NOW,
  );
  assert.ok(r.ok);
  assert.deepEqual(r.value, { target_date: "2026-12-12", guest_count: 1, member_ids: [A, B] });
});

test("요청: 그룹 멤버가 아닌 id 는 버린다", () => {
  const r = parseRequestForm(form({ target_date: "2026-12-12", member_ids: [OUTSIDER, B] }), [A, B], A, 8, NOW);
  assert.ok(r.ok);
  assert.deepEqual(r.value.member_ids, [A, B]);
});

test("요청: 날짜가 없거나 과거이거나 90일을 넘으면 거부", () => {
  for (const d of ["", "2026-12-06", "2027-03-08", "2026-02-30", "abc", "2026-1-5"]) {
    const r = parseRequestForm(form({ target_date: d }), [A], A, 8, NOW);
    assert.ok(!r.ok && r.errors.target_date, d);
  }
  assert.ok(parseRequestForm(form({ target_date: "2026-12-07" }), [A], A, 8, NOW).ok); // 오늘
  assert.ok(parseRequestForm(form({ target_date: "2027-03-07" }), [A], A, 8, NOW).ok); // 오늘+90
});

test("요청: 동행 인원은 0 이상 정수이고 정원을 넘지 못한다", () => {
  for (const g of ["-1", "1.5", "abc"]) {
    const r = parseRequestForm(form({ target_date: "2026-12-12", guest_count: g }), [A], A, 8, NOW);
    assert.ok(!r.ok && r.errors.guest_count, g);
  }
  const over = parseRequestForm(form({ target_date: "2026-12-12", guest_count: "7", member_ids: [B] }), [A, B], A, 8, NOW);
  assert.ok(!over.ok && over.errors.guest_count);
  assert.ok(parseRequestForm(form({ target_date: "2026-12-12", guest_count: "6", member_ids: [B] }), [A, B], A, 8, NOW).ok);
  // 혼자 그룹(정원 1)에는 동행을 넣을 수 없다.
  assert.ok(!parseRequestForm(form({ target_date: "2026-12-12", guest_count: "1" }), [A], A, 1, NOW).ok);
});

test("조건: 정상 입력", () => {
  const r = parseConditionForm(
    form({ start_place_id: "14", available_from: "13:00", available_to: "18:30", mood: "calm", budget_band: "2" }),
  );
  assert.ok(r.ok);
  assert.deepEqual(r.value, { start_place_id: 14, available_from: "13:00", available_to: "18:30", mood: "calm", budget_band: 2 });
});

test("조건: 잘못된 값은 항목별로 거부", () => {
  const r = parseConditionForm(form({ start_place_id: "0", available_from: "25:00", available_to: "", mood: "angry", budget_band: "9" }));
  assert.ok(!r.ok);
  for (const k of ["start_place_id", "available_from", "available_to", "mood", "budget_band"]) assert.ok(r.errors[k], k);
});

test("조건: 시작이 끝보다 늦거나 같으면 거부", () => {
  for (const [from, to] of [["18:00", "13:00"], ["13:00", "13:00"]]) {
    const r = parseConditionForm(form({ start_place_id: "1", available_from: from, available_to: to, mood: "new", budget_band: "1" }));
    assert.ok(!r.ok && r.errors.available_to, `${from}-${to}`);
  }
});

test("라벨과 uuid 확인", () => {
  assert.equal(moodLabel("food"), "맛있는 것");
  assert.equal(moodLabel(null), "-");
  assert.equal(budgetLabel(3), "6~10만원");
  assert.ok(isUuid(A));
  assert.ok(!isUuid("abc"));
});
