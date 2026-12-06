import Link from "next/link";
import { Suspense } from "react";
import { signOut } from "@/app/login/actions";
import { createClient } from "@/lib/supabase/server";

const primaryButton = "rounded-lg bg-zinc-900 px-5 py-3 font-semibold text-white dark:bg-white dark:text-zinc-900";
const secondaryButton = "rounded-lg border border-zinc-300 px-5 py-3 font-semibold dark:border-zinc-700";

// 로그인 상태는 요청 시점에 쿠키를 읽어야 하므로 정적 셸 밖(Suspense)에서 스트리밍한다.
async function Actions() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();

  if (!data.user) {
    return <Link href="/login" className={primaryButton}>시작하기</Link>;
  }

  const { data: profile } = await supabase.from("profiles").select("nickname").eq("id", data.user.id).maybeSingle();
  if (!profile) {
    return <Link href="/onboarding" className={primaryButton}>프로필 입력하기</Link>;
  }

  return (
    <>
      <p className="text-zinc-700 dark:text-zinc-200">{profile.nickname}님, 안녕하세요!</p>
      <div className="flex w-full flex-col gap-3">
        <Link href="/groups/new" className={primaryButton}>그룹 만들기</Link>
        <Link href="/join" className={secondaryButton}>코드로 그룹 입장하기</Link>
        <Link href="/groups" className="text-sm text-zinc-500 underline">내 그룹 보기</Link>
        <Link href="/profile" className="text-sm text-zinc-500 underline">내 정보</Link>
      </div>
      <form action={signOut}>
        <button type="submit" className="text-sm text-zinc-500 underline">로그아웃</button>
      </form>
    </>
  );
}

export default function Home() {
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center gap-4 px-4 text-center">
      <h1 className="text-4xl font-bold tracking-tight">무지개</h1>
      <p className="text-lg text-zinc-600 dark:text-zinc-300">
        서로 다른 우리가 모여, 오늘 서울에서 갈 곳을 정해요.
      </p>
      <Suspense fallback={<div className="h-12" aria-hidden />}>
        <Actions />
      </Suspense>
    </main>
  );
}
