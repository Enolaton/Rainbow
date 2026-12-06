// 나들이 요청 입력 검증. Next 의존성이 없는 순수 함수라 테스트할 수 있다.
// 같은 규칙을 DB 함수(create_outing_request, submit_request_input)가 다시 검증한다. 최종 방어선은 DB 다.

import { BUDGET_BANDS } from "./profile.ts";
import { parseTolerance, type Tolerance } from "./travel.ts";

/** 그날의 기분. DB 함수 submit_request_input 의 허용 값과 같아야 한다. */
export const MOODS = [
  { value: "calm", label: "한적하게" },
  { value: "lively", label: "활기차게" },
  { value: "new", label: "새로운 경험" },
  { value: "food", label: "맛있는 것" },
] as const;

export type Mood = (typeof MOODS)[number]["value"];

export function moodLabel(value: string | null): string {
  return MOODS.find((m) => m.value === value)?.label ?? "-";
}

export function budgetLabel(value: number | null): string {
  return BUDGET_BANDS.find((b) => b.value === value)?.label ?? "-";
}

/** 모임 목적. DB 함수 create_outing_request 의 허용 값과 같아야 한다. */
export const PURPOSES = [
  { value: "food", label: "식사 중심" },
  { value: "play", label: "놀거리 중심" },
  { value: "both", label: "둘 다" },
] as const;

export type Purpose = (typeof PURPOSES)[number]["value"];

/** 끼니·식사 구성. DB 의 outing_requests.meals 허용 값과 같아야 한다. */
export const MEALS = [
  { value: "lunch", label: "점심" },
  { value: "dinner", label: "저녁" },
  { value: "cafe", label: "카페" },
  { value: "drink", label: "술" },
] as const;

export type Meal = (typeof MEALS)[number]["value"];

export function purposeLabel(value: string | null): string {
  return PURPOSES.find((p) => p.value === value)?.label ?? "-";
}

export function mealsLabel(values: readonly string[] | null): string {
  if (!values || values.length === 0) return "-";
  // 화면에서는 점심 → 저녁 → 카페 → 술 순서로 보여 준다.
  return MEALS.filter((m) => values.includes(m.value))
    .map((m) => m.label)
    .join("·");
}

/** 요청할 수 있는 날짜 범위: 오늘부터 90일(DB 함수와 같다). */
export const MAX_DAYS_AHEAD = 90;

/** 한국 시간 기준 오늘 날짜(YYYY-MM-DD). 서버 시간대와 상관없이 같은 값을 준다. */
export function todayKst(now: Date = new Date()): string {
  return new Date(now.getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

export function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function isRealDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: string): boolean => UUID.test(v);

function text(form: FormData, key: string): string {
  const v = form.get(key);
  return typeof v === "string" ? v.trim() : "";
}

export interface RequestInput {
  target_date: string;
  budget_band: number;
  purpose: Purpose;
  meals: Meal[];
  member_ids: string[];
}

export type RequestParse = { ok: true; value: RequestInput } | { ok: false; errors: Record<string, string> };

/**
 * 요청 생성 폼 검증.
 * groupMemberIds: 이 그룹의 멤버 id(서버가 DB 에서 읽은 값). 만든 사람(creatorId)은 항상 참여자에 포함한다.
 */
export function parseRequestForm(
  form: FormData,
  groupMemberIds: readonly string[],
  creatorId: string,
  now: Date = new Date(),
): RequestParse {
  const errors: Record<string, string> = {};

  const target_date = text(form, "target_date");
  const today = todayKst(now);
  if (!isRealDate(target_date)) errors.target_date = "날짜를 골라 주세요.";
  else if (target_date < today || target_date > addDays(today, MAX_DAYS_AHEAD)) {
    errors.target_date = `오늘부터 ${MAX_DAYS_AHEAD}일 안의 날짜를 골라 주세요.`;
  }

  const budgetText = text(form, "budget_band");
  const budget_band = Number(budgetText);
  if (!BUDGET_BANDS.some((b) => String(b.value) === budgetText)) errors.budget_band = "예산을 골라 주세요.";

  const purpose = PURPOSES.find((p) => p.value === text(form, "purpose"))?.value;
  if (!purpose) errors.purpose = "모임 목적을 골라 주세요.";

  const pickedMeals = form.getAll("meals").filter((v): v is string => typeof v === "string");
  const meals = MEALS.filter((m) => pickedMeals.includes(m.value)).map((m) => m.value);
  if (meals.length === 0) errors.meals = "끼니 구성을 하나 이상 골라 주세요.";

  const picked = form.getAll("member_ids").filter((v): v is string => typeof v === "string");
  const member_ids = [...new Set([creatorId, ...picked])].filter((id) => groupMemberIds.includes(id));

  if (Object.keys(errors).length > 0 || !purpose) return { ok: false, errors };
  return { ok: true, value: { target_date, budget_band, purpose, meals, member_ids } };
}

export interface ConditionInput {
  start_label: string;
  start_lat: number;
  start_lng: number;
  mood: Mood;
  travel_tolerance: Tolerance;
}

export type ConditionParse = { ok: true; value: ConditionInput } | { ok: false; errors: Record<string, string> };

/** 출발 지역 좌표는 한반도 범위 안이어야 한다(DB 함수와 같다). */
export function inKorea(lat: number, lng: number): boolean {
  return Number.isFinite(lat) && Number.isFinite(lng) && lat >= 33 && lat <= 39 && lng >= 124 && lng <= 132;
}

/**
 * 조건 입력 폼 검증. 출발 지역은 서버가 카카오 검색으로 찾아 준 후보 중 사용자가 고른 이름과 좌표로 받는다.
 * 좌표는 소수점 3자리(약 100m)로 줄여 저장한다.
 */
export function parseConditionForm(form: FormData): ConditionParse {
  const errors: Record<string, string> = {};

  const start_label = text(form, "start_label");
  const lat = Number(text(form, "start_lat"));
  const lng = Number(text(form, "start_lng"));
  if (start_label.length < 1 || start_label.length > 60 || text(form, "start_lat") === "" || !inKorea(lat, lng)) {
    errors.start_label = "출발 지역을 검색해서 골라 주세요.";
  }

  const mood = MOODS.find((m) => m.value === text(form, "mood"))?.value;
  if (!mood) errors.mood = "기분을 골라 주세요.";

  const travel_tolerance = parseTolerance(text(form, "travel_tolerance"));
  if (!travel_tolerance) errors.travel_tolerance = "이동 허용도를 골라 주세요.";

  if (Object.keys(errors).length > 0 || !mood || !travel_tolerance) return { ok: false, errors };
  return {
    ok: true,
    value: {
      start_label,
      start_lat: Math.round(lat * 1000) / 1000,
      start_lng: Math.round(lng * 1000) / 1000,
      mood,
      travel_tolerance,
    },
  };
}
