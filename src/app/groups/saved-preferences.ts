import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

/**
 * 로그인한 사용자의 저장된 성향(프로필의 좋아하는 것·피하고 싶은 것)을 읽는다.
 * 로그인하지 않았거나 프로필이 없으면(성향 체크 전) 각각 로그인·온보딩으로 보낸다.
 * 요청 시점에 쿠키를 읽으므로 Suspense 안에서만 호출한다.
 */
export async function requireSavedPreferences(here: string): Promise<{ likes: string[]; dislikes: string[] }> {
  const supabase = await createClient();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) redirect(`/login?next=${encodeURIComponent(here)}`);

  const { data: profile } = await supabase
    .from("profiles")
    .select("likes, dislikes")
    .eq("id", userData.user.id)
    .maybeSingle();
  if (!profile) redirect(`/onboarding?next=${encodeURIComponent(here)}`);

  return { likes: profile.likes ?? [], dislikes: profile.dislikes ?? [] };
}
