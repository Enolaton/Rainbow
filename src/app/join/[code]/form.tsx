"use client";

import { useActionState } from "react";
import { joinGroup, type JoinState } from "@/app/groups/actions";
import { PreferencePicker } from "@/app/groups/preference-picker";

export function JoinForm({ code, savedLikes, savedDislikes }: { code: string; savedLikes: string[]; savedDislikes: string[] }) {
  const [state, action, pending] = useActionState(joinGroup, {} as JoinState);

  return (
    <form action={action} className="flex w-full flex-col gap-4">
      <input type="hidden" name="code" value={code} />
      <PreferencePicker savedLikes={savedLikes} savedDislikes={savedDislikes} />
      {state.error && <p role="alert" className="text-sm text-red-600">{state.error}</p>}
      <button
        type="submit"
        disabled={pending}
        className="rounded-lg bg-zinc-900 px-4 py-3 font-semibold text-white disabled:opacity-60 dark:bg-white dark:text-zinc-900"
      >
        {pending ? "참여하는 중…" : "그룹에 참여하기"}
      </button>
    </form>
  );
}
