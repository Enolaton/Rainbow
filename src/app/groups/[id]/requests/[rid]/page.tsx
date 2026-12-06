import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import type { PublicMember } from "@/lib/groups";
import { budgetLabel, isUuid, mealsLabel, moodLabel, purposeLabel } from "@/lib/outings";
import { PART_LABEL, type PartKey, type Scored } from "@/lib/recommend";
import { createClient } from "@/lib/supabase/server";
import { toleranceLabel } from "@/lib/travel";
import { ConditionForm } from "./condition-form";
import { RequestLive } from "./live";
import { retryRecommendation } from "../actions";

interface RecommendationResult {
  places: Scored[];
  meta?: { used?: PartKey[]; travel_used?: boolean };
}

function RecommendationCards({ result }: { result: RecommendationResult }) {
  if (result.places.length === 0) {
    return <p className="text-sm text-zinc-500">모두의 조건에 맞는 곳을 찾지 못했어요. 날씨나 이동 허용도 때문에 후보가 모두 빠졌을 수 있어요.</p>;
  }
  return (
    <ol className="flex flex-col gap-3">
      {result.places.map((p, i) => (
        <li key={p.place_id} className="rounded-lg border border-zinc-300 px-4 py-3 dark:border-zinc-700">
          <div className="flex items-baseline justify-between gap-2">
            <span className="font-medium">
              {i + 1}. {p.name}
            </span>
            <span className="text-sm text-zinc-500">{Math.round(p.score * 100)}점</span>
          </div>
          <p className="mt-0.5 text-xs text-zinc-500">
            {p.category ?? "장소"}
            {p.max_minutes !== null ? ` · 가장 먼 사람 약 ${p.max_minutes}분` : ""}
          </p>
          {p.reasons.length > 0 && (
            <ul className="mt-2 list-disc pl-5 text-sm">
              {p.reasons.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          )}
          <dl className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-zinc-500">
            {(Object.keys(p.parts) as PartKey[]).map((k) => (
              <div key={k} className="flex gap-1">
                <dt>{PART_LABEL[k]}</dt>
                <dd>{Math.round((p.parts[k] ?? 0) * 100)}</dd>
              </div>
            ))}
          </dl>
        </li>
      ))}
    </ol>
  );
}

const STATUS_LABEL: Record<string, string> = {
  collecting: "조건을 받는 중",
  recommended: "추천 완료",
  confirmed: "확정",
};

async function RequestDetail({ params }: { params: PageProps<"/groups/[id]/requests/[rid]">["params"] }) {
  const { id, rid } = await params;
  if (!isUuid(id) || !isUuid(rid)) notFound();
  const here = `/groups/${id}/requests/${rid}`;

  const supabase = await createClient();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) redirect(`/login?next=${encodeURIComponent(here)}`);
  const myId = userData.user.id;

  // 멤버가 아니면 RLS 때문에 행이 보이지 않는다.
  const { data: request } = await supabase
    .from("outing_requests")
    .select("id, group_id, target_date, budget_band, purpose, meals, status")
    .eq("id", rid)
    .eq("group_id", id)
    .maybeSingle();
  if (!request) notFound();

  const [{ data: participants }, { data: memberData }, { data: myInput }] = await Promise.all([
    supabase.from("request_participants").select("user_id, submitted_at").eq("request_id", rid),
    supabase.rpc("group_members_public", { p_group_id: id }),
    // 출발 지역은 본인 행만 읽을 수 있다(RLS).
    supabase
      .from("request_inputs")
      .select("start_label, start_lat, start_lng, mood, travel_tolerance")
      .eq("request_id", rid)
      .eq("user_id", myId)
      .maybeSingle(),
  ]);

  const names = new Map(((memberData ?? []) as PublicMember[]).map((m) => [m.user_id, m.nickname]));
  const rows = participants ?? [];
  const done = rows.filter((p) => p.submitted_at).length;
  const iAmParticipant = rows.some((p) => p.user_id === myId);
  const collecting = request.status === "collecting";

  // 그룹원이면 추천 결과를 읽을 수 있다(RLS). 가장 최근 것이 현재 추천이다.
  const { data: rec } =
    request.status === "collecting"
      ? { data: null }
      : await supabase
          .from("recommendations")
          .select("result")
          .eq("request_id", rid)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle();
  const allDone = rows.length > 0 && done === rows.length;

  const defaults = {
    start_label: myInput?.start_label ?? "",
    start_lat: myInput?.start_lat != null ? String(myInput.start_lat) : "",
    start_lng: myInput?.start_lng != null ? String(myInput.start_lng) : "",
    mood: myInput?.mood ?? "",
    travel_tolerance: myInput?.travel_tolerance ?? "",
  };

  return (
    <>
      <RequestLive requestId={rid} />
      <div className="text-center">
        <h1 className="text-2xl font-bold tracking-tight">{request.target_date}</h1>
        <p className="mt-1 text-sm text-zinc-500">
          {STATUS_LABEL[request.status] ?? request.status} · 입력 {done}/{rows.length}명
        </p>
        <p className="mt-1 text-xs text-zinc-500">
          {purposeLabel(request.purpose)} · {mealsLabel(request.meals)} · 1인 {budgetLabel(request.budget_band)}
        </p>
      </div>

      <section className="w-full text-left">
        <h2 className="mb-2 text-sm font-medium">함께 가는 사람</h2>
        <ul className="flex flex-col gap-2">
          {rows.map((p) => (
            <li key={p.user_id} className="flex items-center justify-between rounded-lg border border-zinc-300 px-4 py-3 dark:border-zinc-700">
              <span>
                {names.get(p.user_id) ?? "멤버"}
                {p.user_id === myId ? " · 나" : ""}
              </span>
              <span className={p.submitted_at ? "text-sm text-green-700 dark:text-green-400" : "text-sm text-zinc-500"}>
                {p.submitted_at ? "입력 완료" : "입력 전"}
              </span>
            </li>
          ))}
        </ul>
      </section>

      {iAmParticipant && collecting && (
        <section className="w-full text-left">
          <h2 className="mb-2 text-sm font-medium">내 조건</h2>
          {myInput && (
            <p className="mb-3 text-xs text-zinc-500">
              저장됨: {myInput.start_label} · {moodLabel(myInput.mood)} · 이동 {toleranceLabel(myInput.travel_tolerance)}
            </p>
          )}
          <ConditionForm
            groupId={id}
            requestId={rid}
            defaults={defaults}
            saved={Boolean(myInput)}
          />
        </section>
      )}

      {!iAmParticipant && <p className="text-sm text-zinc-500">이번 나들이에는 참여하지 않아요.</p>}
      {collecting && !allDone && rows.length > 0 && (
        <p className="text-sm text-zinc-500">
          아직 입력하지 않은 사람: {rows.filter((p) => !p.submitted_at).map((p) => names.get(p.user_id) ?? "멤버").join(", ")}
        </p>
      )}

      {rec && (
        <section className="w-full text-left">
          <h2 className="mb-2 text-sm font-medium">추천 장소</h2>
          <RecommendationCards result={rec.result as RecommendationResult} />
        </section>
      )}

      {iAmParticipant && allDone && (collecting || request.status === "recommended") && (
        <form action={retryRecommendation.bind(null, rid, id)} className="w-full">
          <button type="submit" className="w-full rounded-lg border border-zinc-300 px-4 py-3 text-sm dark:border-zinc-700">
            {collecting ? "추천 받기" : "다시 추천받기"}
          </button>
        </form>
      )}
      <Link href={`/groups/${id}`} className="text-sm text-zinc-500 underline">그룹으로 돌아가기</Link>
    </>
  );
}

export default function RequestPage({ params }: PageProps<"/groups/[id]/requests/[rid]">) {
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col items-center gap-6 px-4 py-10">
      <Suspense fallback={<p className="text-sm text-zinc-500">불러오는 중…</p>}>
        <RequestDetail params={params} />
      </Suspense>
    </main>
  );
}
