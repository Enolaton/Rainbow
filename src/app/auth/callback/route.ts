import { NextResponse, type NextRequest } from "next/server";
import { safeNextPath } from "@/lib/profile";
import { createClient } from "@/lib/supabase/server";

// 카카오 인증 후 돌아오는 곳. 코드를 세션으로 교환하고, 프로필이 없으면 온보딩으로 보낸다.
export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl;
  const code = searchParams.get("code");
  const next = safeNextPath(searchParams.get("next"));

  if (!code) return NextResponse.redirect(`${origin}/login?error=callback`);

  const supabase = await createClient();
  const { error } = await supabase.auth.exchangeCodeForSession(code);
  if (error) return NextResponse.redirect(`${origin}/login?error=callback`);

  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) return NextResponse.redirect(`${origin}/login?error=callback`);

  const { data: profile } = await supabase
    .from("profiles")
    .select("id")
    .eq("id", userData.user.id)
    .maybeSingle();

  // 비밀번호 재설정 링크로 들어온 경우에는 프로필이 없어도 재설정 화면으로 보낸다.
  if (!profile && !next.startsWith("/auth/reset")) {
    return NextResponse.redirect(`${origin}/onboarding?next=${encodeURIComponent(next)}`);
  }
  return NextResponse.redirect(`${origin}${next}`);
}
