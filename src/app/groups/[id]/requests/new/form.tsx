"use client";

import { useActionState } from "react";
import type { PublicMember } from "@/lib/groups";
import { createRequest, type RequestFormState } from "../actions";

const initial: RequestFormState = { errors: {}, values: {} };
const field = "w-full rounded-lg border border-zinc-300 bg-transparent px-3 py-2 dark:border-zinc-700";

export function RequestForm({
  groupId,
  members,
  myId,
  minDate,
  maxDate,
  maxGuests,
}: {
  groupId: string;
  members: PublicMember[];
  myId: string;
  minDate: string;
  maxDate: string;
  maxGuests: number;
}) {
  const [state, action, pending] = useActionState(createRequest, initial);
  const { errors, values } = state;
  // 처음에는 모두 선택. 오류로 되돌아왔을 때는 사용자가 고른 그대로 보여 준다.
  const picked =
    Object.keys(values).length === 0
      ? members.map((m) => m.user_id)
      : Array.isArray(values.member_ids)
        ? values.member_ids
        : [];
  const str = (k: string) => (typeof values[k] === "string" ? (values[k] as string) : "");

  return (
    <form action={action} className="flex w-full flex-col gap-5 text-left">
      <input type="hidden" name="group_id" value={groupId} />

      <div>
        <label htmlFor="target_date" className="mb-1 block text-sm font-medium">날짜 *</label>
        <input id="target_date" name="target_date" type="date" required min={minDate} max={maxDate} defaultValue={str("target_date")} className={field} />
        {errors.target_date && <p role="alert" className="mt-1 text-sm text-red-600">{errors.target_date}</p>}
      </div>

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

      {maxGuests > 0 && (
        <div>
          <label htmlFor="guest_count" className="mb-1 block text-sm font-medium">비회원 동행 인원</label>
          <input
            id="guest_count"
            name="guest_count"
            type="number"
            inputMode="numeric"
            min={0}
            max={maxGuests}
            defaultValue={str("guest_count") || "0"}
            className={field}
          />
          <p className="mt-1 text-xs text-zinc-500">가입하지 않은 사람이 함께 갈 때 인원수만 입력해요.</p>
          {errors.guest_count && <p role="alert" className="mt-1 text-sm text-red-600">{errors.guest_count}</p>}
        </div>
      )}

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
