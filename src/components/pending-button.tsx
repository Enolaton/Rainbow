"use client";

import { useFormStatus } from "react-dom";

/**
 * 폼 제출 버튼. 처리 중에는 글자를 바꾸고 눌러도 다시 보내지 않으며, 오래 걸리는 동작이면 안내 문구(hint)를 아래에 보여 준다.
 * 색 같은 겉모습은 디자인 단계에서 이 한 곳만 바꾸면 되도록 모아 둔다.
 */
export function PendingButton({
  children,
  pendingText,
  hint,
  className,
}: {
  children: React.ReactNode;
  pendingText: string;
  /** 처리 중에만 버튼 아래에 보이는 안내. 예: 추천 계산은 10~20초 걸려요. */
  hint?: string;
  className?: string;
}) {
  const { pending } = useFormStatus();
  return (
    <>
      <button type="submit" disabled={pending} aria-busy={pending} className={`${className ?? ""} active:scale-[0.98] disabled:opacity-60`}>
        {pending ? pendingText : children}
      </button>
      {pending && hint && (
        <p role="status" className="mt-1 text-center text-xs text-zinc-500">
          {hint}
        </p>
      )}
    </>
  );
}
