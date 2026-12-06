"use server";

import { redirect } from "next/navigation";
import { parseProfileForm, safeNextPath } from "@/lib/profile";
import { createClient } from "@/lib/supabase/server";

export interface OnboardingState {
  errors: Record<string, string>;
  values: Record<string, string | string[]>;
}

function raw(form: FormData): OnboardingState["values"] {
  const values: OnboardingState["values"] = {};
  for (const key of new Set(form.keys())) {
    const all = form.getAll(key).filter((v): v is string => typeof v === "string");
    values[key] = key === "likes" || key === "dislikes" ? all : (all[0] ?? "");
  }
  return values;
}

export async function saveProfile(_prev: OnboardingState, form: FormData): Promise<OnboardingState> {
  const values = raw(form);
  const parsed = parseProfileForm(form);
  if (!parsed.ok) return { errors: parsed.errors, values };

  const supabase = await createClient();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) redirect("/login");

  const { error } = await supabase.from("profiles").insert({
    id: userData.user.id,
    ...parsed.value,
    consent_at: new Date().toISOString(),
  });

  if (error) {
    // 23505: 이미 프로필이 있음(중복 제출). 그대로 진행한다.
    if (error.code !== "23505") {
      // 22023: DB 연령 제한 트리거. 그 밖의 오류는 상세를 노출하지 않는다.
      const message = error.code === "22023" ? "만 14세 이상만 이용할 수 있어요." : "저장하지 못했어요. 잠시 후 다시 시도해 주세요.";
      return { errors: { form: message }, values };
    }
  }

  redirect(safeNextPath(form.get("next") as string | null));
}

/** 내 정보 수정. 동의는 가입 때 받았으므로 다시 묻지 않고, 동의 시각도 바꾸지 않는다. */
export async function updateProfile(_prev: OnboardingState, form: FormData): Promise<OnboardingState> {
  const values = raw(form);
  const parsed = parseProfileForm(form, new Date(), { requireConsent: false });
  if (!parsed.ok) return { errors: parsed.errors, values };

  const supabase = await createClient();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) redirect("/login?next=/profile");

  const { error } = await supabase.from("profiles").update(parsed.value).eq("id", userData.user.id);
  if (error) {
    const message = error.code === "22023" ? "만 14세 이상만 이용할 수 있어요." : "저장하지 못했어요. 잠시 후 다시 시도해 주세요.";
    return { errors: { form: message }, values };
  }
  redirect("/");
}
