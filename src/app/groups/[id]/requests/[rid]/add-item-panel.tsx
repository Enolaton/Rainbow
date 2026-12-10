"use client";

import { useActionState, useState, useTransition } from "react";
import { useFormStatus } from "react-dom";
import { ADDABLE_KINDS, KIND_LABELS, type ItemKind, type Nearby } from "@/lib/itinerary";
import { addItemAction, searchNearbyAction, type ItemActionState } from "../actions";

const btn = "rounded-lg border border-zinc-300 px-3 py-1.5 text-sm dark:border-zinc-700";

/** 눌린 줄의 버튼만 "담는 중…"으로 바꾼다(폼마다 따로 진행 상태를 본다). */
function AddButton({ busy }: { busy: boolean }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending || busy} className={btn}>
      {pending ? "담는 중…" : "담기"}
    </button>
  );
}

/**
 * "일정 추가하기": 종류를 고르면 마지막 확정 항목 근처의 후보를 보여 주고, 하나를 담는다.
 * 담으면 일정 끝에 확정 항목으로 붙고 다음 항목을 이어서 추가할 수 있다. 카드 반응으로 정하는 방식은 다음 단계에서 이 자리를 대신한다.
 */
export function AddItemPanel({ groupId, requestId, lastName }: { groupId: string; requestId: string; lastName: string }) {
  const [kind, setKind] = useState<ItemKind | null>(null);
  const [results, setResults] = useState<Nearby[] | null>(null);
  const [searchError, setSearchError] = useState("");
  const [searching, startSearch] = useTransition();
  const [state, action, busyAdding] = useActionState<ItemActionState, FormData>(addItemAction, {});

  function search(k: ItemKind) {
    setKind(k);
    setResults(null);
    setSearchError("");
    startSearch(async () => {
      const r = await searchNearbyAction(requestId, k);
      setResults(r.items);
      setSearchError(r.error ?? "");
    });
  }

  return (
    <div className="flex w-full flex-col gap-3">
      <p className="text-xs text-zinc-500">{lastName} 근처에서 찾아요. 어떤 곳을 더 담을까요?</p>
      <div className="flex gap-2">
        {ADDABLE_KINDS.map((k) => (
          <button
            key={k}
            type="button"
            disabled={searching || busyAdding}
            onClick={() => search(k)}
            className={`${btn} ${kind === k ? "border-zinc-900 bg-zinc-900 text-white dark:border-white dark:bg-white dark:text-zinc-900" : ""}`}
          >
            {KIND_LABELS[k]}
          </button>
        ))}
      </div>
      {searchError && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {searchError}
        </p>
      )}
      {searching && <p className="text-sm text-zinc-500">찾는 중…</p>}
      {results && results.length === 0 && !searching && <p className="text-sm text-zinc-500">주변에서 찾지 못했어요.</p>}
      {kind && results && results.length > 0 && (
        <ul className="flex max-h-72 flex-col gap-1 overflow-y-auto">
          {results.map((r) => (
            <li key={`${r.name}${r.lat}${r.lng}`} className="rounded-lg border border-zinc-200 px-3 py-2 text-sm dark:border-zinc-800">
              <form action={action} className="flex items-center justify-between gap-2">
                <input type="hidden" name="group_id" value={groupId} />
                <input type="hidden" name="request_id" value={requestId} />
                <input type="hidden" name="item" value={JSON.stringify({ kind, name: r.name, address: r.address, lat: r.lat, lng: r.lng, url: r.url })} />
                <span className="min-w-0">
                  <span className="block truncate">{r.name}</span>
                  <span className="block truncate text-xs text-zinc-500">{r.kind_label}</span>
                  {r.url && (
                    <a href={r.url} target="_blank" rel="noopener noreferrer" className="text-xs underline">
                      카카오맵에서 보기
                    </a>
                  )}
                </span>
                <AddButton busy={busyAdding} />
              </form>
            </li>
          ))}
        </ul>
      )}
      {state.error && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {state.error}
        </p>
      )}
    </div>
  );
}
