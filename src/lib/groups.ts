// 그룹 목적과 생성 폼 검증. Next 의존성이 없는 순수 함수라 테스트할 수 있다.

import { INTERESTS } from "./profile.ts";

// DB 의 groups_type_check 와 같은 값이어야 한다(supabase/migrations/20261204000300_group_purposes.sql).
export const GROUP_PURPOSES = [
  { value: "family", label: "가족", hint: "부모님·아이와 함께" },
  { value: "friends", label: "친구", hint: "친구들과 모임" },
  { value: "date", label: "데이트", hint: "연인과 둘이서" },
  { value: "solo", label: "혼자", hint: "나 혼자 나들이" },
] as const;

export type GroupPurpose = (typeof GROUP_PURPOSES)[number]["value"];

export const MAX_GROUP_MEMBERS = 8;

export function purposeLabel(value: string): string {
  return GROUP_PURPOSES.find((p) => p.value === value)?.label ?? value;
}

/** 혼자 그룹은 정원 1명, 나머지는 최대 인원. DB 제약(groups_solo_size_check)과 같은 규칙이다. */
export function maxMembersFor(purpose: GroupPurpose): number {
  return purpose === "solo" ? 1 : MAX_GROUP_MEMBERS;
}

export interface GroupInput {
  name: string;
  type: GroupPurpose;
  max_members: number;
}

export type GroupParse = { ok: true; value: GroupInput } | { ok: false; errors: Record<string, string> };

export function parseGroupForm(form: FormData): GroupParse {
  const errors: Record<string, string> = {};
  const rawName = form.get("name");
  const name = typeof rawName === "string" ? rawName.trim().replace(/\s+/g, " ") : "";
  if (!name) errors.name = "그룹 이름을 입력해 주세요.";
  else if (name.length > 30) errors.name = "그룹 이름은 30자까지 쓸 수 있어요.";

  const rawType = form.get("type");
  const purpose = GROUP_PURPOSES.find((p) => p.value === rawType);
  if (!purpose) errors.type = "그룹 목적을 선택해 주세요.";

  if (Object.keys(errors).length > 0 || !purpose) return { ok: false, errors };
  return { ok: true, value: { name, type: purpose.value, max_members: maxMembersFor(purpose.value) } };
}

/** group_members_public() 이 돌려주는 행. 집·회사 위치와 성별은 포함되지 않는다. */
export interface PublicMember {
  user_id: string;
  nickname: string;
  age_band: number;
  likes: string[];
  dislikes: string[];
  role: "owner" | "member";
}

/** 초대 링크 경로. 코드는 대문자 영숫자만 허용한다. */
export function invitePath(code: string): string {
  return `/join/${encodeURIComponent(code)}`;
}

/** 그룹에 들어갈 때의 취향 선택: 저장된 성향을 쓰거나, 이 그룹에서만 새로 체크한다. */
export type PreferenceChoice =
  | { mode: "saved" }
  | { mode: "new"; likes: string[]; dislikes: string[] };

export type PreferenceParse = { ok: true; value: PreferenceChoice } | { ok: false; error: string };

export function parsePreferenceChoice(form: FormData): PreferenceParse {
  if (form.get("pref_mode") !== "new") return { ok: true, value: { mode: "saved" } };

  const pick = (name: string): string[] => {
    const picked = form.getAll(name).filter((v): v is string => typeof v === "string");
    return [...new Set(picked)].filter((v) => (INTERESTS as readonly string[]).includes(v));
  };
  const likes = pick("likes");
  const dislikes = pick("dislikes");
  if (likes.some((l) => dislikes.includes(l))) {
    return { ok: false, error: "좋아하는 것과 피하고 싶은 것에 같은 항목을 고를 수 없어요." };
  }
  return { ok: true, value: { mode: "new", likes, dislikes } };
}

/** RPC(join_group, set_member_preferences)에 넘길 값. 저장된 성향을 쓰면 둘 다 null 이다. */
export function preferenceArgs(choice: PreferenceChoice): { p_likes: string[] | null; p_dislikes: string[] | null } {
  return choice.mode === "new"
    ? { p_likes: choice.likes, p_dislikes: choice.dislikes }
    : { p_likes: null, p_dislikes: null };
}

/** 초대 코드 입력값 정리: 공백을 지우고 대문자로 바꾼다. 형식이 맞지 않으면 null. */
export function normalizeInviteCode(raw: string): string | null {
  const code = raw.replace(/\s+/g, "").toUpperCase();
  return /^[A-Z0-9]{1,32}$/.test(code) ? code : null;
}
