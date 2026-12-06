"use server";

import { redirect } from "next/navigation";
import { isUuid, parseConditionForm, parseRequestForm } from "@/lib/outings";
import type { PublicMember } from "@/lib/groups";
import { searchStations } from "@/lib/kakao-local";
import type { Region } from "@/lib/regions";
import { runRecommendation } from "@/lib/recommend-run";
import { createClient } from "@/lib/supabase/server";

export interface RequestFormState {
  errors: Record<string, string>;
  values: Record<string, string | string[]>;
}

function rawValues(form: FormData): RequestFormState["values"] {
  const values: RequestFormState["values"] = {};
  for (const key of new Set(form.keys())) {
    const all = form.getAll(key).filter((v): v is string => typeof v === "string");
    values[key] = key === "member_ids" ? all : (all[0] ?? "");
  }
  return values;
}

const GENERIC = "잠시 후 다시 시도해 주세요.";

/** 나들이 요청을 만든다. 날짜·인원·멤버 소속 검증은 DB 함수(create_outing_request)가 다시 한다. */
export async function createRequest(_prev: RequestFormState, form: FormData): Promise<RequestFormState> {
  const values = rawValues(form);
  const groupId = typeof form.get("group_id") === "string" ? (form.get("group_id") as string) : "";
  if (!isUuid(groupId)) return { errors: { form: "그룹을 찾을 수 없어요." }, values };

  const supabase = await createClient();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) redirect(`/login?next=${encodeURIComponent(`/groups/${groupId}/requests/new`)}`);

  const { data: group } = await supabase.from("groups").select("id").eq("id", groupId).maybeSingle();
  if (!group) return { errors: { form: "그룹을 찾을 수 없어요." }, values };
  const { data: members } = await supabase.rpc("group_members_public", { p_group_id: groupId });
  const memberIds = ((members ?? []) as PublicMember[]).map((m) => m.user_id);

  const parsed = parseRequestForm(form, memberIds, userData.user.id);
  if (!parsed.ok) return { errors: parsed.errors, values };

  const { data: requestId, error } = await supabase.rpc("create_outing_request", {
    p_group_id: groupId,
    p_target_date: parsed.value.target_date,
    p_budget_band: parsed.value.budget_band,
    p_purpose: parsed.value.purpose,
    p_meals: parsed.value.meals,
    p_member_ids: parsed.value.member_ids,
  });
  if (error) {
    if (error.code === "28000") redirect(`/login?next=${encodeURIComponent(`/groups/${groupId}/requests/new`)}`);
    // P0001·P0002 는 DB 가 사용자용 문구로 던진 예외다. 그 밖의 오류는 상세를 숨긴다.
    if (error.code === "P0001" || error.code === "P0002") return { errors: { form: error.message }, values };
    console.error("create_outing_request failed:", error.code);
    return { errors: { form: `요청을 만들지 못했어요. ${GENERIC}` }, values };
  }

  redirect(`/groups/${groupId}/requests/${requestId}`);
}

export type RegionSearchState = { regions: Region[]; error?: string };

/** 출발 지하철역 검색. 로그인한 사용자만 쓸 수 있어 카카오 쿼터를 아낀다. */
export async function searchStationsAction(query: string): Promise<RegionSearchState> {
  const q = query.trim().slice(0, 40);
  if (q.length < 1) return { regions: [] };

  const supabase = await createClient();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) return { regions: [], error: "로그인이 필요해요." };

  const regions = await searchStations(q);
  if (regions === null) return { regions: [], error: `검색하지 못했어요. ${GENERIC}` };
  return { regions };
}

/** 내 그날 조건을 저장한다(처음 입력과 수정). 출발 지역 이름과 좌표는 검색 결과에서 고른 값이다. */
export async function saveCondition(_prev: RequestFormState, form: FormData): Promise<RequestFormState> {
  const values = rawValues(form);
  const groupId = typeof form.get("group_id") === "string" ? (form.get("group_id") as string) : "";
  const requestId = typeof form.get("request_id") === "string" ? (form.get("request_id") as string) : "";
  if (!isUuid(groupId) || !isUuid(requestId)) return { errors: { form: "요청을 찾을 수 없어요." }, values };

  const here = `/groups/${groupId}/requests/${requestId}`;
  const parsed = parseConditionForm(form);
  if (!parsed.ok) return { errors: parsed.errors, values };

  const supabase = await createClient();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) redirect(`/login?next=${encodeURIComponent(here)}`);

  const { error } = await supabase.rpc("submit_request_input", {
    p_request_id: requestId,
    p_start_label: parsed.value.start_label,
    p_start_lat: parsed.value.start_lat,
    p_start_lng: parsed.value.start_lng,
    p_mood: parsed.value.mood,
    p_travel_tolerance: parsed.value.travel_tolerance,
  });
  if (error) {
    if (error.code === "28000") redirect(`/login?next=${encodeURIComponent(here)}`);
    if (error.code === "P0001" || error.code === "P0002") return { errors: { form: error.message }, values };
    console.error("submit_request_input failed:", error.code);
    return { errors: { form: `저장하지 못했어요. ${GENERIC}` }, values };
  }

  // 마지막 사람이 입력을 마쳤으면 바로 추천한다. 실패해도 조건 저장은 그대로이고, 화면에서 다시 시도할 수 있다.
  const { data: rows } = await supabase.from("request_participants").select("submitted_at").eq("request_id", requestId);
  if (rows && rows.length > 0 && rows.every((r) => r.submitted_at)) {
    await runRecommendation(requestId);
  }

  redirect(here);
}

/** 추천을 (다시) 계산한다. 요청의 참여자만 할 수 있다. */
export async function retryRecommendation(requestId: string, groupId: string): Promise<void> {
  if (!isUuid(requestId) || !isUuid(groupId)) return;
  const here = `/groups/${groupId}/requests/${requestId}`;
  const supabase = await createClient();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) redirect(`/login?next=${encodeURIComponent(here)}`);

  const { data: me } = await supabase
    .from("request_participants")
    .select("user_id")
    .eq("request_id", requestId)
    .eq("user_id", userData.user.id)
    .maybeSingle();
  const { data: request } = await supabase.from("outing_requests").select("status").eq("id", requestId).maybeSingle();
  if (!me || !request) redirect(here);

  await runRecommendation(requestId, { force: request.status === "recommended" });
  redirect(here);
}
