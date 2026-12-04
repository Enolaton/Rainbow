import { Suspense } from "react";
import { signInWithKakao } from "./actions";

const ERRORS: Record<string, string> = {
  start: "로그인을 시작하지 못했어요. 잠시 후 다시 시도해 주세요.",
  callback: "로그인에 실패했어요. 다시 시도해 주세요.",
};

// searchParams 는 요청 시점 값이라 Suspense 안에서 읽는다.
async function LoginContent({ searchParams }: { searchParams: PageProps<"/login">["searchParams"] }) {
  const params = await searchParams;
  const error = typeof params.error === "string" ? ERRORS[params.error] : undefined;
  const next = typeof params.next === "string" ? params.next : "/";

  return (
    <>
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
      <form action={signInWithKakao} className="w-full">
        <input type="hidden" name="next" value={next} />
        <button
          type="submit"
          className="w-full rounded-lg bg-[#FEE500] px-4 py-3 font-semibold text-[#191919] hover:brightness-95"
        >
          카카오로 시작하기
        </button>
      </form>
    </>
  );
}

export default function LoginPage({ searchParams }: PageProps<"/login">) {
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center gap-6 px-4 text-center">
      <h1 className="text-3xl font-bold tracking-tight">무지개</h1>
      <p className="text-zinc-600 dark:text-zinc-300">
        로그인하고 친구·연인·가족과 함께 오늘 갈 곳을 정해 보세요.
      </p>
      <Suspense fallback={<div className="h-12 w-full" aria-hidden />}>
        <LoginContent searchParams={searchParams} />
      </Suspense>
      <p className="text-xs text-zinc-500">만 14세 이상만 이용할 수 있어요.</p>
    </main>
  );
}
