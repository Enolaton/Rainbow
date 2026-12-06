import { createServerClient } from "@supabase/ssr";
import { io } from "next/cache";
import { cookies } from "next/headers";

// 서버 컴포넌트·Route Handler(/api/*)에서 쓰는 Supabase 클라이언트.
// 요청 쿠키의 로그인 세션으로 동작하므로 RLS가 로그인한 사용자 기준으로 적용된다.
export async function createClient() {
  const cookieStore = await cookies();
  // 세션 확인(getUser 등)은 내부에서 Date.now() 로 토큰 만료를 비교한다. Cache Components 는 이 값이 미리
  // 렌더링된 화면에 굳는 것을 막으므로, 요청 시점에 실행되도록 io() 로 알린다. 요청 중에는 바로 통과한다.
  await io();

  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            for (const { name, value, options } of cookiesToSet) {
              cookieStore.set(name, value, options);
            }
          } catch {
            // 서버 컴포넌트에서는 쿠키를 쓸 수 없다. 세션 갱신은 미들웨어에서 처리한다.
          }
        },
      },
    },
  );
}
