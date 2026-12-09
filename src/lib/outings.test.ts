import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addDays,
  budgetLabel,
  inKorea,
  isUuid,
  moodLabel,
  parseConditionForm,
  parseRequestForm,
  purposesLabel,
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

const okRequest = { target_date: "2026-12-12", budget_band: "2" };

test("오늘은 한국 시간 기준이다", () => {
  assert.equal(todayKst(NOW), "2026-12-07");
  assert.equal(todayKst(new Date("2026-12-06T14:59:59Z")), "2026-12-06");
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
});

test("요청: 정상 입력이면 만든 사람이 항상 포함되고 중복이 없다", () => {
  const r = parseRequestForm(form({ ...okRequest, member_ids: [B, B] }), [A, B, C], A, NOW);
  assert.ok(r.ok);
  assert.deepEqual(r.value, {
    target_date: "2026-12-12",
    start_hour: null,
    end_hour: null,
    budget_band: 2,
    purposes: [],
    meals: ["lunch", "dinner", "cafe", "drink"], // 끼니는 묻지 않고 전체를 넣는다
    member_ids: [A, B],
  });
});

test("요청: 그룹 멤버가 아닌 id 는 버린다", () => {
  const r = parseRequestForm(form({ ...okRequest, member_ids: [OUTSIDER, B] }), [A, B], A, NOW);
  assert.ok(r.ok);
  assert.deepEqual(r.value.member_ids, [A, B]);
});

test("요청: 날짜가 없거나 과거이거나 10일을 넘으면 거부", () => {
  for (const d of ["", "2026-12-06", "2026-12-18", "2026-02-30", "abc", "2026-1-5"]) {
    const r = parseRequestForm(form({ ...okRequest, target_date: d }), [A], A, NOW);
    assert.ok(!r.ok && r.errors.target_date, d);
  }
  assert.ok(parseRequestForm(form({ ...okRequest, target_date: "2026-12-07" }), [A], A, NOW).ok); // 오늘
  assert.ok(parseRequestForm(form({ ...okRequest, target_date: "2026-12-17" }), [A], A, NOW).ok); // 오늘+10
});

test("요청: 예산·목적이 올바르지 않으면 항목별로 거부", () => {
  const bad = parseRequestForm(form({ target_date: "2026-12-12", budget_band: "9", purposes: ["sleep"] }), [A], A, NOW);
  assert.ok(!bad.ok);
  for (const k of ["budget_band", "purposes"]) assert.ok(bad.errors[k], k);
});

test("요청: 예산은 1~5단계만 받는다", () => {
  for (const b of ["0", "6", "", "abc"]) assert.ok(!parseRequestForm(form({ ...okRequest, budget_band: b }), [A], A, NOW).ok, b);
  for (const b of ["1", "5"]) assert.ok(parseRequestForm(form({ ...okRequest, budget_band: b }), [A], A, NOW).ok, b);
});

test("요청: 목적은 비워도 되고, 고르면 화면 순서로 정리되며 중복은 합친다", () => {
  const none = parseRequestForm(form(okRequest), [A], A, NOW);
  assert.ok(none.ok);
  assert.deepEqual(none.value.purposes, []);

  const some = parseRequestForm(form({ ...okRequest, purposes: ["shopping", "meal", "meal"] }), [A], A, NOW);
  assert.ok(some.ok);
  assert.deepEqual(some.value.purposes, ["meal", "shopping"]);
});

test("요청: 목적은 3개까지만 받는다", () => {
  const three = parseRequestForm(form({ ...okRequest, purposes: ["meal", "cafe", "walk"] }), [A], A, NOW);
  assert.ok(three.ok);
  const four = parseRequestForm(form({ ...okRequest, purposes: ["meal", "cafe", "walk", "show"] }), [A], A, NOW);
  assert.ok(!four.ok && four.errors.purposes);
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
  assert.equal(budgetLabel(3), "4~7만원");
  assert.equal(budgetLabel(5), "10만원 이상");
  assert.equal(purposesLabel(["walk", "meal"]), "식사·술 · 산책·힐링"); // 화면 순서로 정리
  assert.equal(purposesLabel([]), "골고루");
  assert.equal(purposesLabel(null), "골고루");
  assert.ok(isUuid(A));
  assert.ok(!isUuid("abc"));
});

test("요청: 시작·종료 시각은 비워 둘 수 있고, 넣으면 정시로 받는다", () => {
  const none = parseRequestForm(form({ ...okRequest, start_hour: "", end_hour: "" }), [A], A, NOW);
  assert.ok(none.ok && none.value.start_hour === null && none.value.end_hour === null);
  const both = parseRequestForm(form({ ...okRequest, start_hour: "14", end_hour: "18" }), [A], A, NOW);
  assert.ok(both.ok && both.value.start_hour === 14 && both.value.end_hour === 18);
  const bad = parseRequestForm(form({ ...okRequest, start_hour: "18", end_hour: "14" }), [A], A, NOW);
  assert.ok(!bad.ok && bad.errors.end_hour);
});

test("요청: 날짜가 오늘이면 지금 이후 시각만 받는다 (NOW = 00:30 → 1시부터)", () => {
  const today = { ...okRequest, target_date: "2026-12-07" };
  assert.ok(!parseRequestForm(form({ ...today, start_hour: "0" }), [A], A, NOW).ok);
  assert.ok(parseRequestForm(form({ ...today, start_hour: "1" }), [A], A, NOW).ok);
  // 다른 날짜는 이른 시각도 괜찮다
  assert.ok(parseRequestForm(form({ ...okRequest, start_hour: "0" }), [A], A, NOW).ok);
});
