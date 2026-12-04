"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { safeNextPath } from "@/lib/profile";
import { createClient } from "@/lib/supabase/server";

// 카카오 로그인 시작. Supabase 가 카카오 인증 페이지 주소를 만들어 주고, 인증이 끝나면 /auth/callback 으로 돌아온다.
export async function signInWithKakao(formData: FormData) {
  const next = safeNextPath(formData.get("next") as string | null);
  const h = await headers();
  const origin = h.get("origin") ?? process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "kakao",
    options: { redirectTo: `${origin}/auth/callback?next=${encodeURIComponent(next)}` },
  });

  if (error || !data.url) redirect("/login?error=start");
  redirect(data.url);
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/");
}
