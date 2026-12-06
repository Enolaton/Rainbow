import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addDays,
  budgetLabel,
  inKorea,
  isUuid,
  mealsLabel,
  moodLabel,
  parseConditionForm,
  parseRequestForm,
  purposeLabel,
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

const okRequest = { target_date: "2026-12-12", budget_band: "2", purpose: "both", meals: ["lunch", "dinner"] };

test("오늘은 한국 시간 기준이다", () => {
  assert.equal(todayKst(NOW), "2026-12-07");
  assert.equal(todayKst(new Date("2026-12-06T14:59:59Z")), "2026-12-06");
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
});

test("요청: 정상 입력이면 만든 사람이 항상 포함되고 중복이 없다", () => {
  const r = parseRequestForm(form({ ...okRequest, meals: ["dinner", "cafe"], member_ids: [B, B] }), [A, B, C], A, NOW);
  assert.ok(r.ok);
  assert.deepEqual(r.value, {
    target_date: "2026-12-12",
    budget_band: 2,
    purpose: "both",
    meals: ["dinner", "cafe"], // 점심 → 저녁 → 카페 → 술 순서로 정리된다
    member_ids: [A, B],
  });
});

test("요청: 그룹 멤버가 아닌 id 는 버린다", () => {
  const r = parseRequestForm(form({ ...okRequest, member_ids: [OUTSIDER, B] }), [A, B], A, NOW);
  assert.ok(r.ok);
  assert.deepEqual(r.value.member_ids, [A, B]);
});

test("요청: 날짜가 없거나 과거이거나 90일을 넘으면 거부", () => {
  for (const d of ["", "2026-12-06", "2027-03-08", "2026-02-30", "abc", "2026-1-5"]) {
    const r = parseRequestForm(form({ ...okRequest, target_date: d }), [A], A, NOW);
    assert.ok(!r.ok && r.errors.target_date, d);
  }
  assert.ok(parseRequestForm(form({ ...okRequest, target_date: "2026-12-07" }), [A], A, NOW).ok); // 오늘
  assert.ok(parseRequestForm(form({ ...okRequest, target_date: "2027-03-07" }), [A], A, NOW).ok); // 오늘+90
});

test("요청: 예산·목적·끼니가 올바르지 않으면 항목별로 거부", () => {
  const bad = parseRequestForm(
    form({ target_date: "2026-12-12", budget_band: "9", purpose: "sleep", meals: ["brunch"] }),
    [A],
    A,
    NOW,
  );
  assert.ok(!bad.ok);
  for (const k of ["budget_band", "purpose", "meals"]) assert.ok(bad.errors[k], k);

  const none = parseRequestForm(form({ target_date: "2026-12-12", budget_band: "2", purpose: "food" }), [A], A, NOW);
  assert.ok(!none.ok && none.errors.meals);
});

test("조건: 정상 입력은 좌표를 소수점 3자리로 줄인다", () => {
  const r = parseConditionForm(
    form({
      start_label: "서울 성동구 성수동1가",
      start_lat: "37.5417253860375",
      start_lng: "127.043351028535",
      mood: "calm",
      travel_tolerance: "little",
    }),
  );
  assert.ok(r.ok);
  assert.deepEqual(r.value, {
    start_label: "서울 성동구 성수동1가",
    start_lat: 37.542,
    start_lng: 127.043,
    mood: "calm",
    travel_tolerance: "little",
  });
});

test("조건: 서울 밖(경기·부산 등)도 한반도 안이면 받는다", () => {
  const r = parseConditionForm(
    form({ start_label: "경기 수원시", start_lat: "37.2636", start_lng: "127.0287", mood: "new", travel_tolerance: "any" }),
  );
  assert.ok(r.ok);
});

test("조건: 잘못된 값은 항목별로 거부", () => {
  const r = parseConditionForm(
    form({ start_label: "", start_lat: "", start_lng: "", mood: "angry", travel_tolerance: "far" }),
  );
  assert.ok(!r.ok);
  for (const k of ["start_label", "mood", "travel_tolerance"]) assert.ok(r.errors[k], k);
});

test("조건: 한반도 밖 좌표와 너무 긴 이름은 거부", () => {
  const base = { mood: "new", travel_tolerance: "any" };
  assert.ok(!parseConditionForm(form({ ...base, start_label: "도쿄", start_lat: "35.68", start_lng: "139.69" })).ok);
  assert.ok(!parseConditionForm(form({ ...base, start_label: "가".repeat(61), start_lat: "37.5", start_lng: "127" })).ok);
  assert.ok(!parseConditionForm(form({ ...base, start_label: "x", start_lat: "abc", start_lng: "127" })).ok);
});

test("한반도 범위 확인", () => {
  assert.ok(inKorea(37.5, 127));
  assert.ok(!inKorea(35.68, 139.69));
  assert.ok(!inKorea(Number.NaN, 127));
});

test("라벨과 uuid 확인", () => {
  assert.equal(moodLabel("food"), "맛있는 것");
  assert.equal(moodLabel(null), "-");
  assert.equal(budgetLabel(3), "6~10만원");
  assert.equal(purposeLabel("play"), "놀거리 중심");
  assert.equal(mealsLabel(["drink", "lunch"]), "점심·술");
  assert.equal(mealsLabel([]), "-");
  assert.ok(isUuid(A));
  assert.ok(!isUuid("abc"));
});
