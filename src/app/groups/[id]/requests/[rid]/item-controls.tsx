"use client";

import { useActionState } from "react";
import { cancelItemAction, confirmItemAction, type ItemActionState } from "../actions";

/** 좋아요가 가장 많은 카드 하나로 항목을 정한다. 요청을 만든 사람에게만 보인다. */
export function ConfirmCardButton({
  groupId,
  requestId,
  itemId,
  cardId,
  name,
}: {
  groupId: string;
  requestId: string;
  itemId: string;
  cardId: string;
  name: string;
}) {
  const [state, action, pending] = useActionState<ItemActionState, FormData>(confirmItemAction, {});
  return (
    <form action={action} className="inline">
      <input type="hidden" name="group_id" value={groupId} />
      <input type="hidden" name="request_id" value={requestId} />
      <input type="hidden" name="item_id" value={itemId} />
      <input type="hidden" name="card_id" value={cardId} />
      <button
        type="submit"
        disabled={pending}
        aria-label={`${name}로 정하기`}
        className="rounded-md border border-zinc-300 px-2 py-1 text-xs active:scale-[0.98] disabled:opacity-60 dark:border-zinc-700"
      >
        {pending ? "정하는 중…" : "여기로 정하기"}
      </button>
      {state.error && (
        <span role="alert" className="ml-2 text-xs text-red-600 dark:text-red-400">
          {state.error}
        </span>
      )}
    </form>
  );
}

/** 투표 중인 항목을 취소한다(카드와 반응도 지워진다). 요청을 만든 사람에게만 보인다. */
export function CancelItemButton({ groupId, requestId }: { groupId: string; requestId: string }) {
  const [state, action, pending] = useActionState<ItemActionState, FormData>(cancelItemAction, {});
  return (
    <form action={action} className="mt-3">
      <input type="hidden" name="group_id" value={groupId} />
      <input type="hidden" name="request_id" value={requestId} />
      <button type="submit" disabled={pending} className="text-xs text-zinc-500 underline disabled:opacity-60">
        {pending ? "취소하는 중…" : "이 항목 취소하기"}
      </button>
      {state.error && (
        <span role="alert" className="ml-2 text-xs text-red-600 dark:text-red-400">
          {state.error}
        </span>
      )}
    </form>
  );
}
