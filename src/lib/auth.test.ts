import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveProvider, signInErrorMessage, validateEmail, validatePassword } from "./auth.ts";

test("허용된 제공자만 통과한다", () => {
  assert.equal(resolveProvider("kakao")?.supabase, "kakao");
  assert.equal(resolveProvider("google")?.supabase, "google");
  for (const bad of ["naver", "github", "custom:evil", "", null, undefined, 1]) assert.equal(resolveProvider(bad), null, String(bad));
});

test("이메일 검증", () => {
  assert.equal(validateEmail("a@b.co"), null);
  assert.equal(validateEmail("  a@b.co "), null);
  for (const bad of ["", "abc", "a@b", "a b@c.com", "@b.com", "a@" + "b".repeat(260) + ".com"]) {
    assert.ok(validateEmail(bad), bad);
  }
});

test("비밀번호: 8자 이상, 영문+숫자, 72바이트 이하", () => {
  assert.equal(validatePassword("abcd1234"), null);
  assert.ok(validatePassword("abc123"));
  assert.ok(validatePassword("abcdefgh"));
  assert.ok(validatePassword("12345678"));
  assert.ok(validatePassword("a1" + "가".repeat(25))); // 3바이트 × 25 + 2 = 77
  assert.equal(validatePassword("a1" + "가".repeat(20)), null); // 62바이트
});

test("로그인 오류 문구는 계정 존재 여부를 드러내지 않는다", () => {
  assert.match(signInErrorMessage("email_not_confirmed"), /인증/);
  assert.match(signInErrorMessage("over_request_rate_limit"), /잠시/);
  assert.equal(signInErrorMessage("invalid_credentials"), signInErrorMessage("user_not_found"));
  assert.equal(signInErrorMessage(undefined), "이메일 또는 비밀번호가 올바르지 않아요.");
});
