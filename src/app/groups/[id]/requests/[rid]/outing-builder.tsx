"use client";

import { useActionState, useState, useTransition } from "react";
import type { ItemKind, Nearby } from "@/lib/itinerary";
import { confirmOutingAction, searchNearbyAction, type ConfirmState } from "../actions";

const field = "rounded-lg border border-zinc-300 bg-transparent px-2 py-1.5 text-sm dark:border-zinc-700";
const btn = "rounded-lg border border-zinc-300 px-3 py-1.5 text-sm dark:border-zinc-700";

interface Candidate {
  place_id: number;
  name: string;
}
interface Meal {
  value: ItemKind;
  label: string;
}
interface Picked extends Nearby {
  kind: ItemKind;
}

/**
 * 요청을 만든 사람이 코스를 정한다: 추천 장소 하나(주 장소) + 주변 식당·카페를 순서대로.
 * 시간 배정은 없고 순서만 정한다. 식당·카페는 카카오 장소 검색 결과에서 고른다.
 */
export function OutingBuilder({
  groupId,
  requestId,
  candidates,
  defaultMainId,
  meals,
}: {
  groupId: string;
  requestId: string;
  candidates: Candidate[];
  defaultMainId: number;
  meals: Meal[];
}) {
  const [mainId, setMainId] = useState(defaultMainId);
  const [picked, setPicked] = useState<Picked[]>([]);
  const [category, setCategory] = useState<"FD6" | "CE7">("FD6");
  const [results, setResults] = useState<Nearby[] | null>(null);
  const [searchError, setSearchError] = useState("");
  const [searching, startSearch] = useTransition();
  const [state, action, pending] = useActionState<ConfirmState, FormData>(confirmOutingAction, {});

  const foodKinds = meals.filter((m) => m.value !== "cafe");
  const hasCafe = meals.some((m) => m.value === "cafe");
  const kindFor = (c: "FD6" | "CE7"): ItemKind | null => (c === "CE7" ? (hasCafe ? "cafe" : null) : (foodKinds[0]?.value ?? null));

  function search(c: "FD6" | "CE7") {
    setCategory(c);
    setSearchError("");
    startSearch(async () => {
      const r = await searchNearbyAction(requestId, mainId, c);
      setResults(r.items);
      setSearchError(r.error ?? "");
    });
  }

  function add(n: Nearby) {
    const kind = kindFor(category);
    if (!kind || picked.length >= 11) return;
    setPicked((p) => [...p, { ...n, kind }]);
  }
  const move = (i: number, d: -1 | 1) =>
    setPicked((p) => {
      const j = i + d;
      if (j < 0 || j >= p.length) return p;
      const next = [...p];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });

  const items = [
    { kind: "place", place_id: mainId },
    ...picked.map(({ kind, name, address, lat, lng, url }) => ({ kind, name, address, lat, lng, url })),
  ];

  return (
    <form action={action} className="flex w-full flex-col gap-4">
      <input type="hidden" name="group_id" value={groupId} />
      <input type="hidden" name="request_id" value={requestId} />
      <input type="hidden" name="items" value={JSON.stringify(items)} />

      <fieldset>
        <legend className="mb-1 text-sm font-medium">1. 갈 곳 고르기</legend>
        <div className="flex flex-col gap-1">
          {candidates.map((c) => (
            <label key={c.place_id} className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name="main_preview"
                checked={mainId === c.place_id}
                onChange={() => {
                  setMainId(c.place_id);
                  setResults(null);
                }}
              />
              {c.name}
            </label>
          ))}
        </div>
      </fieldset>

      <div>
        <p className="mb-1 text-sm font-medium">2. 주변 식당·카페 담기</p>
        <div className="mb-2 flex gap-2">
          <button type="button" className={btn} disabled={searching || foodKinds.length === 0} onClick={() => search("FD6")}>
            식당·술집 찾기
          </button>
          <button type="button" className={btn} disabled={searching || !hasCafe} onClick={() => search("CE7")}>
            카페 찾기
          </button>
        </div>
        {searchError && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{searchError}</p>}
        {searching && <p className="text-sm text-zinc-500">찾는 중…</p>}
        {results && results.length === 0 && !searching && <p className="text-sm text-zinc-500">주변에서 찾지 못했어요.</p>}
        {results && results.length > 0 && (
          <ul className="flex max-h-72 flex-col gap-1 overflow-y-auto">
            {results.map((r) => (
              <li key={`${r.name}${r.lat}${r.lng}`} className="flex items-center justify-between gap-2 rounded-lg border border-zinc-200 px-3 py-2 text-sm dark:border-zinc-800">
                <span className="min-w-0">
                  <span className="block truncate">{r.name}</span>
                  <span className="block truncate text-xs text-zinc-500">
                    {r.kind_label}
                    {r.distance !== null ? ` · ${r.distance}m` : ""}
                  </span>
                </span>
                <button type="button" className={btn} onClick={() => add(r)}>
                  담기
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div>
        <p className="mb-1 text-sm font-medium">3. 순서 정하기</p>
        <ol className="flex flex-col gap-1 text-sm">
          <li className="rounded-lg bg-zinc-100 px-3 py-2 dark:bg-zinc-800">1. {candidates.find((c) => c.place_id === mainId)?.name}</li>
          {picked.map((p, i) => (
            <li key={`${p.name}${i}`} className="flex items-center gap-2 rounded-lg border border-zinc-200 px-3 py-2 dark:border-zinc-800">
              <span className="min-w-0 flex-1 truncate">
                {i + 2}. {p.name}
              </span>
              <select
                aria-label={`${p.name} 종류`}
                className={field}
                value={p.kind}
                onChange={(e) => setPicked((all) => all.map((x, j) => (j === i ? { ...x, kind: e.target.value as ItemKind } : x)))}
              >
                {meals.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
              <button type="button" className={btn} aria-label="위로" onClick={() => move(i, -1)}>↑</button>
              <button type="button" className={btn} aria-label="아래로" onClick={() => move(i, 1)}>↓</button>
              <button type="button" className={btn} aria-label="빼기" onClick={() => setPicked((all) => all.filter((_, j) => j !== i))}>×</button>
            </li>
          ))}
        </ol>
        <p className="mt-1 text-xs text-zinc-500">갈 곳이 첫 번째로 고정되고, 담은 식당·카페의 순서는 바꿀 수 있어요.</p>
      </div>

      {state.error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{state.error}</p>}
      <button type="submit" disabled={pending} className="rounded-lg bg-zinc-900 px-4 py-3 text-white disabled:opacity-60 dark:bg-white dark:text-zinc-900">
        {pending ? "확정하는 중…" : "코스 확정하기"}
      </button>
    </form>
  );
}
