"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { Reaction } from "@/lib/itinerary";
import { reactCardAction } from "../actions";

export interface DeckCardView {
  id: string;
  name: string;
  address: string | null;
  url: string | null;
  label: string | null;
  reason: string | null;
}

const BUTTONS: { value: Reaction; label: string; cls: string }[] = [
  { value: "like", label: "좋아요", cls: "border-zinc-900 bg-zinc-900 text-white dark:border-white dark:bg-white dark:text-zinc-900" },
  { value: "dislike", label: "싫어요", cls: "border-zinc-300 dark:border-zinc-700" },
  { value: "hold", label: "보류", cls: "border-zinc-300 dark:border-zinc-700" },
];

const REACTION_LABEL: Record<Reaction, string> = { like: "좋아요", dislike: "싫어요", hold: "보류" };

/**
 * 카드를 한 장씩 보여 주고 좋아요/싫어요/보류를 받는다. 반응은 바로 화면에 반영하고(낙관적) 서버에는 조용히 저장한다.
 * 안 누른 카드를 먼저, 보류한 카드는 마지막에 다시 보여 준다. 모든 카드에 반응하면 화면을 새로 읽어 좋아요 수를 보여 준다.
 */
export function CardDeck({ cards, initial }: { cards: DeckCardView[]; initial: Record<string, Reaction> }) {
  const router = useRouter();
  const [reactions, setReactions] = useState<Record<string, Reaction>>(initial);
  const [error, setError] = useState("");
  const [reviewing, setReviewing] = useState(false);
  const [, startTransition] = useTransition();

  const unreacted = cards.filter((c) => !reactions[c.id]);
  const holds = cards.filter((c) => reactions[c.id] === "hold");
  const current = unreacted[0] ?? (reviewing ? holds[0] : undefined);
  const done = cards.length - unreacted.length;

  function react(card: DeckCardView, value: Reaction) {
    const before = reactions[card.id];
    setError("");
    setReactions((r) => ({ ...r, [card.id]: value }));
    startTransition(async () => {
      const res = await reactCardAction(card.id, value);
      if (res.error) {
        setReactions((r) => {
          const next = { ...r };
          if (before) next[card.id] = before;
          else delete next[card.id];
          return next;
        });
        setError(res.error);
        return;
      }
      // 마지막 카드까지 눌렀으면 서버 화면을 새로 읽어 좋아요 수와 정하기 버튼을 보여 준다.
      if (unreacted.length - (before ? 0 : 1) === 0) router.refresh();
    });
  }

  return (
    <div className="flex w-full flex-col gap-3">
      <p className="text-xs text-zinc-500" aria-live="polite">
        내 반응 {done}/{cards.length}장
      </p>
      {current ? (
        <div className="rounded-lg border border-zinc-300 px-4 py-4 dark:border-zinc-700">
          <p className="text-xs text-zinc-500">{reviewing && reactions[current.id] === "hold" ? "보류했던 카드" : `${done + 1}번째 카드`}</p>
          <p className="mt-1 text-lg font-medium">{current.name}</p>
          {current.label && <p className="text-sm text-zinc-500">{current.label}</p>}
          {current.address && <p className="text-xs text-zinc-500">{current.address}</p>}
          {current.reason && <p className="mt-2 text-sm">{current.reason}</p>}
          {current.url && (
            <a href={current.url} target="_blank" rel="noopener noreferrer" className="mt-1 inline-block text-xs underline">
              카카오맵에서 보기
            </a>
          )}
          <div className="mt-3 flex gap-2">
            {BUTTONS.map((b) => (
              <button
                key={b.value}
                type="button"
                onClick={() => react(current, b.value)}
                className={`flex-1 rounded-lg border px-3 py-2 text-sm active:scale-[0.98] ${b.cls}`}
              >
                {b.label}
              </button>
            ))}
          </div>
          <p className="mt-2 text-xs text-zinc-500">가격·평점·영업시간은 카카오가 주지 않아 보여 드리지 못해요. 링크에서 확인해 주세요.</p>
        </div>
      ) : (
        <div className="rounded-lg border border-zinc-300 px-4 py-3 text-sm dark:border-zinc-700">
          <p>모든 카드에 반응했어요.</p>
          {holds.length > 0 && (
            <button type="button" onClick={() => setReviewing(true)} className="mt-1 text-xs underline">
              보류한 {holds.length}장 다시 보기
            </button>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
      <details className="text-xs text-zinc-500">
        <summary className="cursor-pointer">내 반응 보기</summary>
        <ul className="mt-1 flex flex-col gap-0.5">
          {cards.map((c) => (
            <li key={c.id}>
              {c.name} · {reactions[c.id] ? REACTION_LABEL[reactions[c.id]] : "아직"}
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}
