"use server";

import { redirect } from "next/navigation";
import { DELETE_WORD } from "@/lib/account";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export interface DeleteState {
  error?: string;
}

/**
 * 회원 탈퇴. 내가 그룹장인 그룹은 다른 멤버에게 넘기고(없으면 그룹이 사라진다), 계정과 프로필·내 조건·투표를 지운다.
 * 계정 삭제는 service role 이 필요해 서버에서만 한다.
 */
export async function deleteAccount(_prev: DeleteState, form: FormData): Promise<DeleteState> {
  if (form.get("confirm") !== DELETE_WORD) return { error: `확인을 위해 ‘${DELETE_WORD}’를 입력해 주세요.` };

  const supabase = await createClient();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) redirect("/login?next=/profile");
  const uid = userData.user.id;

  const admin = createAdminClient();
  if (!admin) {
    console.error("SUPABASE_SERVICE_ROLE_KEY 가 설정돼 있지 않아요.");
    return { error: "지금은 탈퇴할 수 없어요. 잠시 후 다시 시도해 주세요." };
  }

  const prep = await admin.rpc("prepare_account_deletion", { p_uid: uid });
  if (prep.error) {
    console.error("prepare_account_deletion failed:", prep.error.code);
    return { error: "탈퇴하지 못했어요. 잠시 후 다시 시도해 주세요." };
  }
  const del = await admin.auth.admin.deleteUser(uid);
  if (del.error) {
    console.error("deleteUser failed:", del.error.status ?? "error");
    return { error: "탈퇴하지 못했어요. 잠시 후 다시 시도해 주세요." };
  }

  await supabase.auth.signOut().catch(() => undefined);
  redirect("/");
}
