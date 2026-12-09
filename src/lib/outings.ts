// 일정 만들기 입력 검증. Next 의존성이 없는 순수 함수라 테스트할 수 있다.
// 같은 규칙을 DB 함수(create_outing_request, submit_request_input)가 다시 검증한다. 최종 방어선은 DB 다.

import { BUDGET_BANDS } from "./profile.ts";
import { nowHourKst, parseHours } from "./time-window.ts";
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

/**
 * 일정의 목적. 최대 MAX_PURPOSES 개까지 고르고, 아무것도 고르지 않으면 '골고루'다.
 * DB 의 outing_requests.purposes 허용 값과 같아야 하고, 추천 엔진의 PURPOSE_INTERESTS 키와도 같아야 한다.
 */
export const PURPOSES = [
  { value: "meal", label: "식사·술" },
  { value: "cafe", label: "카페" },
  { value: "walk", label: "산책·힐링" },
  { value: "culture", label: "전시·문화" },
  { value: "show", label: "영화·공연" },
  { value: "activity", label: "액티비티·체험" },
  { value: "shopping", label: "쇼핑" },
] as const;

export type Purpose = (typeof PURPOSES)[number]["value"];

export const MAX_PURPOSES = 3;

/** 일정에 담을 수 있는 식당·카페 종류. DB 의 outing_requests.meals 허용 값과 같아야 한다(요청마다 전체가 들어간다). */
export const MEALS = [
  { value: "lunch", label: "점심" },
  { value: "dinner", label: "저녁" },
  { value: "cafe", label: "카페" },
  { value: "drink", label: "술" },
] as const;

export type Meal = (typeof MEALS)[number]["value"];

/** 고른 목적을 화면 순서대로 '·'로 잇는다. 고른 게 없으면 '골고루'. */
export function purposesLabel(values: readonly string[] | null): string {
  const labels = PURPOSES.filter((p) => values?.includes(p.value)).map((p) => p.label);
  return labels.length > 0 ? labels.join(" · ") : "골고루";
}

/** 요청할 수 있는 날짜 범위: 오늘부터 10일(DB 함수와 같다). 기상청 단기·중기예보가 닿는 범위다. */
export const MAX_DAYS_AHEAD = 10;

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
  /** 만남 시작·종료 시각(정시). null = 미정. */
  start_hour: number | null;
  end_hour: number | null;
  budget_band: number;
  purposes: Purpose[];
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

  // 시각은 정시 단위, 둘 다 비워 둘 수 있다. 날짜가 오늘이면 지금 이후만 받는다.
  const hours = parseHours(text(form, "start_hour"), text(form, "end_hour"), target_date === today, nowHourKst(now));
  if (!hours.ok) Object.assign(errors, hours.errors);

  const budgetText = text(form, "budget_band");
  const budget_band = Number(budgetText);
  if (!BUDGET_BANDS.some((b) => String(b.value) === budgetText)) errors.budget_band = "예산을 골라 주세요.";

  // 목적은 고르지 않아도 된다('골고루'). 알 수 없는 값이 섞였거나 너무 많이 고르면 거부한다.
  const pickedPurposes = form.getAll("purposes").filter((v): v is string => typeof v === "string");
  const purposes = PURPOSES.filter((p) => pickedPurposes.includes(p.value)).map((p) => p.value);
  if (pickedPurposes.some((v) => !PURPOSES.some((p) => p.value === v))) errors.purposes = "목적 값이 올바르지 않아요.";
  else if (purposes.length > MAX_PURPOSES) errors.purposes = `목적은 ${MAX_PURPOSES}개까지 고를 수 있어요.`;

  const picked = form.getAll("member_ids").filter((v): v is string => typeof v === "string");
  const member_ids = [...new Set([creatorId, ...picked])].filter((id) => groupMemberIds.includes(id));

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  // 끼니는 요청 때 묻지 않는다. 일정을 짤 때 식당·카페를 자유롭게 담으므로 DB 에는 전체를 넣어 둔다.
  const meals = MEALS.map((m) => m.value);
  const start_hour = hours.ok ? hours.start : null;
  const end_hour = hours.ok ? hours.end : null;
  return { ok: true, value: { target_date, start_hour, end_hour, budget_band, purposes, meals, member_ids } };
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
