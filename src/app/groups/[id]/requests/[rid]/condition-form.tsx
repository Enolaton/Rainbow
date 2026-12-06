"use client";

import { useActionState } from "react";
import { BUDGET_BANDS } from "@/lib/profile";
import { MOODS } from "@/lib/outings";
import { saveCondition, type RequestFormState } from "../actions";

const field = "w-full rounded-lg border border-zinc-300 bg-transparent px-3 py-2 dark:border-zinc-700";

export interface PlaceOption {
  id: number;
  name: string;
}

export interface ConditionDefaults {
  start_place_id: string;
  available_from: string;
  available_to: string;
  mood: string;
  budget_band: string;
}

export function ConditionForm({
  groupId,
  requestId,
  places,
  defaults,
  saved,
}: {
  groupId: string;
  requestId: string;
  places: PlaceOption[];
  defaults: ConditionDefaults;
  saved: boolean;
}) {
  const [state, action, pending] = useActionState(saveCondition, { errors: {}, values: {} } as RequestFormState);
  const { errors, values } = state;
  const str = (k: keyof ConditionDefaults) => (typeof values[k] === "string" ? (values[k] as string) : defaults[k]);
  const err = (k: string) =>
    errors[k] ? (
      <p role="alert" className="mt-1 text-sm text-red-600">
        {errors[k]}
      </p>
    ) : null;

  return (
    <form action={action} className="flex w-full flex-col gap-5 text-left">
      <input type="hidden" name="group_id" value={groupId} />
      <input type="hidden" name="request_id" value={requestId} />

      <div>
        <label htmlFor="start_place_id" className="mb-1 block text-sm font-medium">출발지 *</label>
        <select id="start_place_id" name="start_place_id" required defaultValue={str("start_place_id")} className={field}>
          <option value="">가까운 장소를 골라 주세요</option>
          {places.map((p) => (
            <option key={p.id} value={p.id}>{p.name}</option>
          ))}
        </select>
        <p className="mt-1 text-xs text-zinc-500">서울 주요 121곳 중 출발할 곳과 가까운 곳을 고르면 돼요. 다른 멤버에게는 보이지 않아요.</p>
        {err("start_place_id")}
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div>
          <label htmlFor="available_from" className="mb-1 block text-sm font-medium">가능 시작 *</label>
          <input id="available_from" name="available_from" type="time" required defaultValue={str("available_from")} className={field} />
          {err("available_from")}
        </div>
        <div>
          <label htmlFor="available_to" className="mb-1 block text-sm font-medium">가능 끝 *</label>
          <input id="available_to" name="available_to" type="time" required defaultValue={str("available_to")} className={field} />
          {err("available_to")}
        </div>
      </div>

      <fieldset>
        <legend className="mb-1 block text-sm font-medium">오늘의 기분 *</legend>
        <div className="grid grid-cols-2 gap-2">
          {MOODS.map((m) => (
            <label
              key={m.value}
              className="cursor-pointer rounded-lg border border-zinc-300 px-3 py-3 text-center has-[:checked]:border-zinc-900 has-[:checked]:bg-zinc-900 has-[:checked]:text-white dark:border-zinc-700 dark:has-[:checked]:border-white dark:has-[:checked]:bg-white dark:has-[:checked]:text-zinc-900"
            >
              <input type="radio" name="mood" value={m.value} required defaultChecked={str("mood") === m.value} className="sr-only" />
              {m.label}
            </label>
          ))}
        </div>
        {err("mood")}
      </fieldset>

      <div>
        <label htmlFor="budget_band" className="mb-1 block text-sm font-medium">1인 예산 *</label>
        <select id="budget_band" name="budget_band" required defaultValue={str("budget_band")} className={field}>
          <option value="">골라 주세요</option>
          {BUDGET_BANDS.map((b) => (
            <option key={b.value} value={b.value}>{b.label}</option>
          ))}
        </select>
        {err("budget_band")}
      </div>

      {errors.form && <p role="alert" className="text-sm text-red-600">{errors.form}</p>}
      <button
        type="submit"
        disabled={pending}
        className="rounded-lg bg-zinc-900 px-4 py-3 font-semibold text-white disabled:opacity-60 dark:bg-white dark:text-zinc-900"
      >
        {pending ? "저장 중…" : saved ? "조건 수정하기" : "조건 입력 완료"}
      </button>
    </form>
  );
}
