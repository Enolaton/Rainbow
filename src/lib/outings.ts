// 나들이 요청 입력 검증. Next 의존성이 없는 순수 함수라 테스트할 수 있다.
// 같은 규칙을 DB 함수(create_outing_request, submit_request_input)가 다시 검증한다. 최종 방어선은 DB 다.

import { BUDGET_BANDS } from "./profile.ts";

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

export interface RequestInput {
  target_date: string;
  guest_count: number;
  member_ids: string[];
}

export type RequestParse = { ok: true; value: RequestInput } | { ok: false; errors: Record<string, string> };

/**
 * 요청 생성 폼 검증.
 * groupMemberIds: 이 그룹의 멤버 id(서버가 DB 에서 읽은 값). 만든 사람(creatorId)은 항상 참여자에 포함한다.
 * maxMembers: 그룹 정원. 참여 인원 + 비회원 동행이 이를 넘을 수 없다.
 */
export function parseRequestForm(
  form: FormData,
  groupMemberIds: readonly string[],
  creatorId: string,
  maxMembers: number,
  now: Date = new Date(),
): RequestParse {
  const errors: Record<string, string> = {};

  const rawDate = form.get("target_date");
  const target_date = typeof rawDate === "string" ? rawDate.trim() : "";
  const today = todayKst(now);
  if (!isRealDate(target_date)) errors.target_date = "날짜를 골라 주세요.";
  else if (target_date < today || target_date > addDays(today, MAX_DAYS_AHEAD)) {
    errors.target_date = `오늘부터 ${MAX_DAYS_AHEAD}일 안의 날짜를 골라 주세요.`;
  }

  const rawGuests = form.get("guest_count");
  const guestText = typeof rawGuests === "string" ? rawGuests.trim() : "";
  const guest_count = guestText === "" ? 0 : Number(guestText);
  if (!Number.isInteger(guest_count) || guest_count < 0) errors.guest_count = "비회원 동행 인원은 0 이상의 정수로 입력해 주세요.";

  const picked = form.getAll("member_ids").filter((v): v is string => typeof v === "string");
  const member_ids = [...new Set([creatorId, ...picked])].filter((id) => groupMemberIds.includes(id));

  if (!errors.guest_count && member_ids.length + guest_count > maxMembers) {
    errors.guest_count = `참여 인원과 비회원 동행을 합쳐 ${maxMembers}명을 넘을 수 없어요.`;
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, value: { target_date, guest_count, member_ids } };
}

export interface ConditionInput {
  start_place_id: number;
  available_from: string; // HH:MM
  available_to: string; // HH:MM
  mood: Mood;
  budget_band: number;
}

export type ConditionParse = { ok: true; value: ConditionInput } | { ok: false; errors: Record<string, string> };

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** 조건 입력 폼 검증. 출발지는 places.id(121곳 중 하나)로 받는다. 실제 존재 여부와 좌표는 DB 가 확인한다. */
export function parseConditionForm(form: FormData): ConditionParse {
  const errors: Record<string, string> = {};
  const str = (k: string): string => {
    const v = form.get(k);
    return typeof v === "string" ? v.trim() : "";
  };

  const placeText = str("start_place_id");
  const start_place_id = Number(placeText);
  if (!/^\d{1,6}$/.test(placeText) || start_place_id < 1) errors.start_place_id = "출발지를 골라 주세요.";

  const available_from = str("available_from");
  const available_to = str("available_to");
  if (!TIME.test(available_from)) errors.available_from = "시작 시간을 입력해 주세요.";
  if (!TIME.test(available_to)) errors.available_to = "끝나는 시간을 입력해 주세요.";
  if (!errors.available_from && !errors.available_to && available_from >= available_to) {
    errors.available_to = "끝나는 시간은 시작 시간보다 늦어야 해요.";
  }

  const mood = MOODS.find((m) => m.value === str("mood"))?.value;
  if (!mood) errors.mood = "기분을 골라 주세요.";

  const budgetText = str("budget_band");
  const budget_band = Number(budgetText);
  if (!BUDGET_BANDS.some((b) => String(b.value) === budgetText)) errors.budget_band = "예산을 골라 주세요.";

  if (Object.keys(errors).length > 0 || !mood) return { ok: false, errors };
  return { ok: true, value: { start_place_id, available_from, available_to, mood, budget_band } };
}
