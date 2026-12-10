import { PendingButton } from "@/components/pending-button";
import { PART_LABEL, type PartKey, type Scored, type WeightAdjustment } from "@/lib/recommend";
import type { EventBrief } from "@/lib/recommend-run";

export interface RecommendationResult {
  places: Scored[];
  /** place_id → 그날 근처에서 열리는 행사. 예전에 저장된 결과에는 없다. */
  events?: Record<number, EventBrief[]>;
  meta?: { used?: PartKey[]; travel_used?: boolean; adjustments?: WeightAdjustment[]; notes?: string[] };
}

export interface VoteInfo {
  counts: Map<number, number>;
  mine: number | null;
  onVote: (choice: number) => (() => Promise<void>) | undefined;
}

/** 추천 3곳 카드. 투표 정보가 없으면 읽기 전용(공유 페이지)으로 그린다. */
export function RecommendationCards({ result, votes, headcount }: { result: RecommendationResult; votes?: VoteInfo; headcount: number }) {
  if (result.places.length === 0) {
    return <p className="text-sm text-zinc-500">모두의 조건에 맞는 곳을 찾지 못했어요. 날씨나 이동 허용도 때문에 후보가 모두 빠졌을 수 있어요.</p>;
  }
  const adjustments = result.meta?.adjustments ?? [];
  const notes = result.meta?.notes ?? [];
  return (
    <>
    {notes.length > 0 && (
      <ul className="mb-3 list-disc pl-5 text-xs text-zinc-500">
        {notes.map((n) => (
          <li key={n}>{n}</li>
        ))}
      </ul>
    )}
    {adjustments.length > 0 && (
      <ul className="mb-3 list-disc pl-5 text-xs text-zinc-500">
        {adjustments.map((a) => (
          <li key={a.part}>{a.reason}</li>
        ))}
      </ul>
    )}
    <ol className="flex flex-col gap-3">
      {result.places.map((p, i) => (
        <li key={p.place_id} className="rounded-lg border border-zinc-300 px-4 py-3 dark:border-zinc-700">
          <div className="flex items-baseline justify-between gap-2">
            <span className="font-medium">
              {i + 1}. {p.name}
            </span>
            <span className="text-sm text-zinc-500">{Math.round(p.score * 100)}점</span>
          </div>
          {votes && (
            <div className="mt-1 flex items-center gap-2 text-xs text-zinc-500">
              <span>{votes.counts.get(i + 1) ?? 0}표</span>
              {votes.onVote(i + 1) && (
                <form action={votes.onVote(i + 1)}>
                  <PendingButton pendingText="투표하는 중…" className="rounded-md border border-zinc-300 px-2 py-1 dark:border-zinc-700">
                    {votes.mine === i + 1 ? "내 투표 ✓" : "여기로 투표"}
                  </PendingButton>
                </form>
              )}
            </div>
          )}
          <p className="mt-0.5 text-xs text-zinc-500">
            {p.category ?? "장소"}
            {p.max_minutes !== null ? ` · ${headcount > 1 ? "가장 먼 사람 " : ""}약 ${p.max_minutes}분` : ""}
          </p>
          {p.reasons.length > 0 && (
            <ul className="mt-2 list-disc pl-5 text-sm">
              {p.reasons.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          )}
          {(result.events?.[p.place_id] ?? []).length > 0 && (
            <div className="mt-2 text-sm">
              <p className="text-xs text-zinc-500">이 날 근처에서 열리는 행사</p>
              <ul className="mt-1 list-disc pl-5">
                {result.events![p.place_id].map((e) => (
                  <li key={e.title}>
                    {e.url ? (
                      <a href={e.url} target="_blank" rel="noopener noreferrer" className="underline">
                        {e.title}
                      </a>
                    ) : (
                      e.title
                    )}
                    <span className="text-xs text-zinc-500">
                      {[e.category, e.is_free === true ? "무료" : null].filter(Boolean).map((s) => ` · ${s}`).join("")}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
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
    </>
  );
}
