"use client";

import { useActionState } from "react";
import type { PublicMember } from "@/lib/groups";
import { MEALS, PURPOSES } from "@/lib/outings";
import { BUDGET_BANDS } from "@/lib/profile";
import { createRequest, type RequestFormState } from "../actions";

const initial: RequestFormState = { errors: {}, values: {} };
const field = "w-full rounded-lg border border-zinc-300 bg-transparent px-3 py-2 dark:border-zinc-700";
const chip =
  "cursor-pointer rounded-lg border border-zinc-300 px-3 py-3 text-center text-sm has-[:checked]:border-zinc-900 has-[:checked]:bg-zinc-900 has-[:checked]:text-white dark:border-zinc-700 dark:has-[:checked]:border-white dark:has-[:checked]:bg-white dark:has-[:checked]:text-zinc-900";

export function RequestForm({
  groupId,
  members,
  myId,
  minDate,
  maxDate,
  defaultBudget,
}: {
  groupId: string;
  members: PublicMember[];
  myId: string;
  minDate: string;
  maxDate: string;
  defaultBudget: string;
}) {
  const [state, action, pending] = useActionState(createRequest, initial);
  const { errors, values } = state;
  const fresh = Object.keys(values).length === 0;
  const str = (k: string) => (typeof values[k] === "string" ? (values[k] as string) : "");
  const list = (k: string) => (Array.isArray(values[k]) ? (values[k] as string[]) : []);
  // 처음에는 모두 선택. 오류로 되돌아왔을 때는 사용자가 고른 그대로 보여 준다.
  const picked = fresh ? members.map((m) => m.user_id) : list("member_ids");
  const meals = fresh ? ["lunch", "dinner"] : list("meals");
  const err = (k: string) =>
    errors[k] ? (
      <p role="alert" className="mt-1 text-sm text-red-600">
        {errors[k]}
      </p>
    ) : null;

  return (
    <form action={action} className="flex w-full flex-col gap-5 text-left">
      <input type="hidden" name="group_id" value={groupId} />

      <div>
        <label htmlFor="target_date" className="mb-1 block text-sm font-medium">날짜 *</label>
        <input id="target_date" name="target_date" type="date" required min={minDate} max={maxDate} defaultValue={str("target_date")} className={field} />
        {err("target_date")}
      </div>

      <div>
        <label htmlFor="budget_band" className="mb-1 block text-sm font-medium">1인 예산 *</label>
        <select id="budget_band" name="budget_band" required defaultValue={str("budget_band") || defaultBudget} className={field}>
          <option value="">골라 주세요</option>
          {BUDGET_BANDS.map((b) => (
            <option key={b.value} value={b.value}>{b.label}</option>
          ))}
        </select>
        <p className="mt-1 text-xs text-zinc-500">이번 나들이에 모두가 함께 쓸 예산이에요.</p>
        {err("budget_band")}
      </div>

      <fieldset>
        <legend className="mb-1 block text-sm font-medium">모임 목적 *</legend>
        <div className="grid grid-cols-3 gap-2">
          {PURPOSES.map((p) => (
            <label key={p.value} className={chip}>
              <input type="radio" name="purpose" value={p.value} required defaultChecked={(str("purpose") || "both") === p.value} className="sr-only" />
              {p.label}
            </label>
          ))}
        </div>
        {err("purpose")}
      </fieldset>

      <fieldset>
        <legend className="mb-1 block text-sm font-medium">끼니·식사 구성 *</legend>
        <div className="grid grid-cols-4 gap-2">
          {MEALS.map((m) => (
            <label key={m.value} className={chip}>
              <input type="checkbox" name="meals" value={m.value} defaultChecked={meals.includes(m.value)} className="sr-only" />
              {m.label}
            </label>
          ))}
        </div>
        <p className="mt-1 text-xs text-zinc-500">하루 일정에 넣을 식사를 골라요. 여러 개 고를 수 있어요.</p>
        {err("meals")}
      </fieldset>

      <fieldset>
        <legend className="mb-1 block text-sm font-medium">이번에 가는 사람</legend>
        <div className="flex flex-col gap-2">
          {members.map((m) => {
            const isMe = m.user_id === myId;
            return (
              <label
                key={m.user_id}
                className="flex cursor-pointer items-center gap-3 rounded-lg border border-zinc-300 px-4 py-3 dark:border-zinc-700"
              >
                <input
                  type="checkbox"
                  name="member_ids"
                  value={m.user_id}
                  defaultChecked={isMe || picked.includes(m.user_id)}
                  disabled={isMe}
                />
                {/* 만든 사람은 항상 포함된다. 비활성 체크박스는 전송되지 않으므로 서버가 따로 넣는다. */}
                <span>{m.nickname}</span>
                {isMe && <span className="text-xs text-zinc-500">나 (항상 포함)</span>}
              </label>
            );
          })}
        </div>
      </fieldset>

      {errors.form && <p role="alert" className="text-sm text-red-600">{errors.form}</p>}
      <button
        type="submit"
        disabled={pending}
        className="rounded-lg bg-zinc-900 px-4 py-3 font-semibold text-white disabled:opacity-60 dark:bg-white dark:text-zinc-900"
      >
        {pending ? "만드는 중…" : "나들이 요청 만들기"}
      </button>
    </form>
  );
}
