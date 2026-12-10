import type { createClient } from "@/lib/supabase/server";

/**
 * 로그인한 사용자의 id 를 돌려준다(없으면 null). getUser() 는 매번 인증 서버에 물어서 왕복이 한 번 늘지만,
 * getClaims() 는 토큰의 서명을 공개키로 직접 검증하므로 네트워크 왕복이 없다(이 프로젝트는 비대칭 서명 키를 쓴다).
 * 이메일 같은 사용자 정보가 필요한 곳은 getUser() 를 그대로 쓴다. 데이터 접근 권한은 RLS 와 DB 함수가 다시 확인한다.
 * 탈퇴·로그아웃한 사용자의 토큰은 만료(보통 1시간)까지 유효하지만, DB 도 같은 토큰의 auth.uid() 로 판단하므로
 * 서버 쪽만 새로 약해지는 것은 아니다.
 */
export async function currentUserId(supabase: Awaited<ReturnType<typeof createClient>>): Promise<string | null> {
  const { data } = await supabase.auth.getClaims();
  const sub = data?.claims?.sub;
  return typeof sub === "string" && sub !== "" ? sub : null;
}
