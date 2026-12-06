import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

// 로그인 없이 볼 수 있는 경로. 그 밖의 경로는 로그인 페이지로 보낸다.
// /r 은 공유 링크(추천 결과 공개 보기, 기획안·DB의 /r/[id])용으로 미리 열어 둔다.
const PUBLIC_PREFIXES = ["/login", "/auth", "/privacy", "/r/"];

function isPublic(pathname: string): boolean {
  return pathname === "/" || PUBLIC_PREFIXES.some((p) => pathname === p || pathname.startsWith(p.endsWith("/") ? p : `${p}/`));
}

// 요청마다 만료 임박한 세션 토큰을 갱신하고, 로그인하지 않은 사용자를 /login 으로 보낸다.
// 여기서는 JWT 서명만 확인(getClaims)하는 낙관적 검사만 한다. 데이터 접근 권한은 RLS 와 각 서버 코드가 다시 확인한다.
export async function updateSession(request: NextRequest): Promise<NextResponse> {
  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
          response = NextResponse.next({ request });
          for (const { name, value, options } of cookiesToSet) response.cookies.set(name, value, options);
        },
      },
    },
  );

  // createServerClient 와 getClaims 사이에 다른 코드를 넣지 말 것: 세션이 무작위로 풀릴 수 있다.
  const { data } = await supabase.auth.getClaims();
  const signedIn = Boolean(data?.claims);

  if (!signedIn && !isPublic(request.nextUrl.pathname)) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    url.searchParams.set("next", request.nextUrl.pathname + request.nextUrl.search);
    const redirect = NextResponse.redirect(url);
    // 갱신된 쿠키를 리다이렉트 응답에도 실어 보낸다.
    for (const c of response.cookies.getAll()) redirect.cookies.set(c);
    return redirect;
  }

  return response;
}
