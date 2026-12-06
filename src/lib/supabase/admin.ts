import { createClient } from "@supabase/supabase-js";

// service role 클라이언트. RLS 를 건너뛰므로 서버 코드에서, 호출자의 권한을 확인한 뒤에만 쓴다.
// 키는 서버 환경 변수 SUPABASE_SERVICE_ROLE_KEY 에만 둔다(NEXT_PUBLIC_ 금지, 브라우저로 보내지 않는다).
export function createAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}
