"use server";

import { redirect } from "next/navigation";
import { isUuid, parseConditionForm, parseRequestForm } from "@/lib/outings";
import type { PublicMember } from "@/lib/groups";
import { NEARBY_CATEGORIES, parseItems, type ItemKind, type Nearby, type NearbyCategory } from "@/lib/itinerary";
import { searchNearby, searchStations } from "@/lib/kakao-local";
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

/** 추천 3곳 중 하나에 투표한다(바꿀 수 있다). 참여자만 할 수 있고, 검증은 DB 함수가 한다. */
export async function voteAction(recommendationId: string, choice: number, groupId: string, requestId: string): Promise<void> {
  if (!isUuid(recommendationId) || !isUuid(groupId) || !isUuid(requestId)) return;
  const here = `/groups/${groupId}/requests/${requestId}`;
  const supabase = await createClient();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) redirect(`/login?next=${encodeURIComponent(here)}`);
  const { error } = await supabase.rpc("cast_vote", { p_recommendation_id: recommendationId, p_choice: choice });
  if (error && error.code !== "P0001" && error.code !== "P0002") console.error("cast_vote failed:", error.code);
  redirect(here);
}

/** 다녀온 뒤 평가(1 좋았어요, -1 별로예요). 바꿀 수 있다. 참여자·확정·날짜 검증은 DB 함수가 한다. */
export async function rateAction(recommendationId: string, rating: number, groupId: string, requestId: string): Promise<void> {
  if (!isUuid(recommendationId) || !isUuid(groupId) || !isUuid(requestId) || (rating !== 1 && rating !== -1)) return;
  const here = `/groups/${groupId}/requests/${requestId}`;
  const supabase = await createClient();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) redirect(`/login?next=${encodeURIComponent(here)}`);
  const { error } = await supabase.rpc("rate_outing", { p_recommendation_id: recommendationId, p_rating: rating });
  if (error && error.code !== "P0001" && error.code !== "P0002") console.error("rate_outing failed:", error.code);
  redirect(here);
}

export type NearbyState = { items: Nearby[]; error?: string };

/** 고른 추천 장소 주변의 식당·카페. 장소 좌표는 서버가 DB 에서 읽고, 로그인한 그룹원만 쓸 수 있다. */
export async function searchNearbyAction(requestId: string, placeId: number, category: string): Promise<NearbyState> {
  if (!isUuid(requestId) || !Number.isInteger(placeId) || !NEARBY_CATEGORIES.includes(category as NearbyCategory)) {
    return { items: [], error: "검색할 수 없어요." };
  }
  const supabase = await createClient();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) return { items: [], error: "로그인이 필요해요." };
  const { data: request } = await supabase.from("outing_requests").select("id").eq("id", requestId).maybeSingle();
  if (!request) return { items: [], error: "요청을 찾을 수 없어요." };
  const { data: place } = await supabase.from("places").select("lat, lng").eq("id", placeId).maybeSingle();
  if (!place || place.lat === null || place.lng === null) return { items: [], error: "장소를 찾을 수 없어요." };

  const items = await searchNearby({ lat: place.lat, lng: place.lng }, category as NearbyCategory);
  if (items === null) return { items: [], error: `검색하지 못했어요. ${GENERIC}` };
  return { items };
}

export interface ConfirmState {
  error?: string;
}

/** 일정을 확정한다. 요청을 만든 사람만 할 수 있다(DB 함수가 확인). */
export async function confirmOutingAction(_prev: ConfirmState, form: FormData): Promise<ConfirmState> {
  const groupId = typeof form.get("group_id") === "string" ? (form.get("group_id") as string) : "";
  const requestId = typeof form.get("request_id") === "string" ? (form.get("request_id") as string) : "";
  if (!isUuid(groupId) || !isUuid(requestId)) return { error: "요청을 찾을 수 없어요." };
  const here = `/groups/${groupId}/requests/${requestId}`;

  const supabase = await createClient();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) redirect(`/login?next=${encodeURIComponent(here)}`);

  const { data: request } = await supabase.from("outing_requests").select("meals").eq("id", requestId).maybeSingle();
  if (!request) return { error: "요청을 찾을 수 없어요." };

  const { data: places } = await supabase.from("places").select("id, area_nm, lat, lng");
  const byId = new Map((places ?? []).map((p) => [p.id, p]));
  const allowed = ["lunch", "dinner", "cafe", "drink"].filter((k) => (request.meals as string[]).includes(k)) as ItemKind[];
  const parsed = parseItems(
    form.get("items"),
    (id) => {
      const p = byId.get(id);
      return p && p.lat !== null && p.lng !== null ? { name: p.area_nm, lat: p.lat, lng: p.lng } : null;
    },
    allowed,
  );
  if (!parsed.ok) return { error: parsed.error };

  // 주 장소의 place_id 는 DB 함수에 함께 넘긴다.
  const raw = JSON.parse(form.get("items") as string) as { place_id?: number }[];
  const items = parsed.value.map((it, i) => ({ ...it, place_id: i === 0 ? raw[0].place_id : null }));

  const { error } = await supabase.rpc("confirm_outing", { p_request_id: requestId, p_items: items });
  if (error) {
    if (error.code === "28000") redirect(`/login?next=${encodeURIComponent(here)}`);
    if (error.code === "P0001" || error.code === "P0002") return { error: error.message };
    console.error("confirm_outing failed:", error.code);
    return { error: `확정하지 못했어요. ${GENERIC}` };
  }
  redirect(here);
}
