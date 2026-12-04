// 로그인 방식과 이메일·비밀번호 검증. Next 의존성이 없는 순수 함수라 테스트할 수 있다.

// Supabase 에 등록한 제공자 이름. 네이버는 MVP 에서 제외했다(커스텀 OAuth2 설정이 복잡해 사용자 반응을 본 뒤 추가).
export const SOCIAL_PROVIDERS = [
  { id: "kakao", supabase: "kakao", label: "카카오로 시작하기" },
  { id: "google", supabase: "google", label: "Google로 시작하기" },
] as const;

export type SocialProviderId = (typeof SOCIAL_PROVIDERS)[number]["id"];

/** 폼에서 받은 값을 허용된 제공자로만 바꾼다. 임의 문자열이 signInWithOAuth 로 넘어가지 않게 한다. */
export function resolveProvider(id: unknown): (typeof SOCIAL_PROVIDERS)[number] | null {
  return SOCIAL_PROVIDERS.find((p) => p.id === id) ?? null;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateEmail(value: string): string | null {
  const v = value.trim();
  if (v.length === 0 || v.length > 254 || !EMAIL_RE.test(v)) return "이메일 주소를 확인해 주세요.";
  return null;
}

// 8자 이상, 영문과 숫자를 모두 포함. 72자 제한은 bcrypt 가 72바이트까지만 읽기 때문이다(한글은 3바이트).
export function validatePassword(value: string): string | null {
  if (value.length < 8) return "비밀번호는 8자 이상이어야 해요.";
  if (new TextEncoder().encode(value).length > 72) return "비밀번호가 너무 길어요.";
  if (!/[A-Za-z]/.test(value) || !/\d/.test(value)) return "영문과 숫자를 함께 사용해 주세요.";
  return null;
}

/** Supabase 오류 코드를 사용자에게 보여 줄 문구로 바꾼다. 계정 존재 여부를 드러내지 않는 문구만 쓴다. */
export function signInErrorMessage(code: string | undefined): string {
  if (code === "email_not_confirmed") return "이메일 인증을 먼저 완료해 주세요. 받은 편지함을 확인해 주세요.";
  if (code === "over_request_rate_limit" || code === "over_email_send_rate_limit") {
    return "요청이 너무 많아요. 잠시 후 다시 시도해 주세요.";
  }
  return "이메일 또는 비밀번호가 올바르지 않아요.";
}
