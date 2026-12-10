"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { isUuid, parseConditionForm, parseRequestForm } from "@/lib/outings";
import type { PublicMember } from "@/lib/groups";
import { acceptsKind, ADDABLE_KINDS, KIND_CATEGORY, pickDeck, REACTIONS, type ItemKind } from "@/lib/itinerary";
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

/** 일정(요청)을 만든다. 날짜·인원·멤버 소속 검증은 DB 함수(create_outing_request)가 다시 한다. */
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
    p_start_hour: parsed.value.start_hour,
    p_end_hour: parsed.value.end_hour,
    p_budget_band: parsed.value.budget_band,
    p_purposes: parsed.value.purposes,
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

/** 카드 묶음을 고를 후보 풀 크기(카카오에서 이만큼 모아 그중 10장을 고른다). */
const SEARCH_POOL = 30;

export interface ItemActionState {
  error?: string;
}

function ids(form: FormData) {
  const groupId = typeof form.get("group_id") === "string" ? (form.get("group_id") as string) : "";
  const requestId = typeof form.get("request_id") === "string" ? (form.get("request_id") as string) : "";
  return isUuid(groupId) && isUuid(requestId) ? { groupId, requestId, here: `/groups/${groupId}/requests/${requestId}` } : null;
}

/** DB 함수가 사용자용 문구로 던진 예외(P0001·P0002)는 그대로 보여 주고, 그 밖의 오류는 상세를 숨긴다. */
function itemError(name: string, error: { code?: string; message: string }, here: string, fallback: string): ItemActionState {
  if (error.code === "28000") redirect(`/login?next=${encodeURIComponent(here)}`);
  if (error.code === "P0001" || error.code === "P0002") return { error: error.message };
  console.error(`${name} failed:`, error.code);
  return { error: `${fallback} ${GENERIC}` };
}

/** 추천 3곳 중 하나를 첫 장소로 확정한다(요청을 만든 사람만, DB 함수가 확인). 담은 항목이 없을 때만 바꿀 수 있다. */
export async function confirmFirstPlaceAction(_prev: ItemActionState, form: FormData): Promise<ItemActionState> {
  const where = ids(form);
  if (!where) return { error: "요청을 찾을 수 없어요." };
  const placeId = Number(form.get("place_id"));
  if (!Number.isInteger(placeId) || placeId < 1) return { error: "첫 장소를 골라 주세요." };

  const supabase = await createClient();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) redirect(`/login?next=${encodeURIComponent(where.here)}`);

  const { error } = await supabase.rpc("confirm_first_place", { p_request_id: where.requestId, p_place_id: placeId });
  if (error) return itemError("confirm_first_place", error, where.here, "확정하지 못했어요.");
  redirect(where.here);
}

/**
 * 항목을 열고 후보 카드 묶음을 만든다(요청을 만든 사람만). 직전 확정 항목 근처의 후보를 카카오에서 찾아
 * 처음 3장은 서로 다른 분류로 섞고 10장까지 카드로 저장한다. 투표자 명단은 DB 함수가 이 시점의 참여자로 고정한다.
 */
export async function openItemAction(_prev: ItemActionState, form: FormData): Promise<ItemActionState> {
  const where = ids(form);
  if (!where) return { error: "요청을 찾을 수 없어요." };
  const kind = form.get("kind");
  const category = typeof kind === "string" ? KIND_CATEGORY[kind as ItemKind] : undefined;
  if (typeof kind !== "string" || !ADDABLE_KINDS.includes(kind as ItemKind) || !category) return { error: "고를 수 없는 종류예요." };

  const supabase = await createClient();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) redirect(`/login?next=${encodeURIComponent(where.here)}`);

  const { data: request } = await supabase.from("outing_requests").select("id, created_by, status").eq("id", where.requestId).maybeSingle();
  if (!request || request.created_by !== userData.user.id) return { error: "요청을 찾을 수 없어요." };
  const { data: last } = await supabase
    .from("outing_items")
    .select("name, lat, lng")
    .eq("request_id", where.requestId)
    .eq("status", "confirmed")
    .order("position", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!last || last.lat === null || last.lng === null) return { error: "먼저 첫 장소를 확정해 주세요." };

  const found = await searchNearby({ lat: last.lat, lng: last.lng }, category, (n) => acceptsKind(kind as ItemKind, n.group), SEARCH_POOL);
  if (found === null) return { error: `후보를 찾지 못했어요. ${GENERIC}` };
  if (found.length === 0) return { error: "주변에서 후보를 찾지 못했어요. 다른 종류를 골라 주세요." };

  const { error } = await supabase.rpc("open_outing_item", {
    p_request_id: where.requestId,
    p_kind: kind,
    p_cards: pickDeck(found, last.name ?? "앞 장소"),
  });
  if (error) return itemError("open_outing_item", error, where.here, "항목을 열지 못했어요.");
  revalidatePath(where.here);
  return {};
}

/**
 * 카드에 반응한다. 반응마다 화면을 새로 읽으면 느리므로 이 함수는 저장만 하고, 화면은 낙관적으로 먼저 바꾼다.
 * 투표자인지·투표 중인지는 DB 함수가 확인한다.
 */
export async function reactCardAction(cardId: string, reaction: string): Promise<{ error?: string }> {
  if (!isUuid(cardId) || !(REACTIONS as readonly string[]).includes(reaction)) return { error: "반응할 수 없어요." };
  const supabase = await createClient();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) return { error: "로그인이 필요해요." };
  const { error } = await supabase.rpc("react_card", { p_card_id: cardId, p_reaction: reaction });
  if (error) {
    if (error.code === "P0001" || error.code === "P0002") return { error: error.message };
    console.error("react_card failed:", error.code);
    return { error: `저장하지 못했어요. ${GENERIC}` };
  }
  return {};
}

/** 좋아요가 가장 많은 카드 중 하나로 항목을 확정한다(요청을 만든 사람만, 규칙은 DB 함수가 확인). */
export async function confirmItemAction(_prev: ItemActionState, form: FormData): Promise<ItemActionState> {
  const where = ids(form);
  const itemId = form.get("item_id");
  const cardId = form.get("card_id");
  if (!where || typeof itemId !== "string" || typeof cardId !== "string" || !isUuid(itemId) || !isUuid(cardId)) return { error: "고를 수 없는 카드예요." };

  const supabase = await createClient();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) redirect(`/login?next=${encodeURIComponent(where.here)}`);

  const { error } = await supabase.rpc("confirm_outing_item", { p_item_id: itemId, p_card_id: cardId });
  if (error) return itemError("confirm_outing_item", error, where.here, "정하지 못했어요.");
  revalidatePath(where.here);
  return {};
}

/** 투표 중인 항목을 취소한다(카드와 반응도 함께 지워진다). 요청을 만든 사람만. */
export async function cancelItemAction(_prev: ItemActionState, form: FormData): Promise<ItemActionState> {
  const where = ids(form);
  if (!where) return { error: "요청을 찾을 수 없어요." };

  const supabase = await createClient();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) redirect(`/login?next=${encodeURIComponent(where.here)}`);

  const { error } = await supabase.rpc("cancel_outing_item", { p_request_id: where.requestId });
  if (error) return itemError("cancel_outing_item", error, where.here, "취소하지 못했어요.");
  revalidatePath(where.here);
  return {};
}

/** 마지막 항목을 뺀다(첫 장소는 뺄 수 없다). */
export async function removeLastItemAction(_prev: ItemActionState, form: FormData): Promise<ItemActionState> {
  const where = ids(form);
  if (!where) return { error: "요청을 찾을 수 없어요." };

  const supabase = await createClient();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) redirect(`/login?next=${encodeURIComponent(where.here)}`);

  const { error } = await supabase.rpc("remove_outing_item", { p_request_id: where.requestId });
  if (error) return itemError("remove_outing_item", error, where.here, "빼지 못했어요.");
  revalidatePath(where.here);
  return {};
}
