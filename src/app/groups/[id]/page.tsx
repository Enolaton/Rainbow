import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { invitePath, purposeLabel, type PublicMember } from "@/lib/groups";
import { createClient } from "@/lib/supabase/server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function GroupDetail({ params }: { params: PageProps<"/groups/[id]">["params"] }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();

  const supabase = await createClient();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) redirect(`/login?next=/groups/${id}`);

  // 멤버가 아니면 RLS 때문에 행이 보이지 않는다.
  const { data: group } = await supabase
    .from("groups")
    .select("id, name, type, invite_code, max_members, owner_id")
    .eq("id", id)
    .maybeSingle();
  if (!group) notFound();

  // 집·회사 위치와 성별은 제외된 공개용 정보만 받는다.
  const { data } = await supabase.rpc("group_members_public", { p_group_id: id });
  const members = (data ?? []) as PublicMember[];
  const isOwner = group.owner_id === userData.user.id;

  return (
    <>
      <div className="text-center">
        <h1 className="text-2xl font-bold tracking-tight">{group.name}</h1>
        <p className="mt-1 text-sm text-zinc-500">
          {purposeLabel(group.type)} · {members.length}/{group.max_members}명
        </p>
      </div>

      {group.type !== "solo" && (
        <section className="w-full rounded-lg border border-zinc-300 p-4 text-left dark:border-zinc-700">
          <h2 className="text-sm font-medium">초대하기</h2>
          <p className="mt-2 break-all font-mono text-lg tracking-wider">{group.invite_code}</p>
          <p className="mt-1 break-all text-xs text-zinc-500">링크: {invitePath(group.invite_code)}</p>
          <p className="mt-2 text-xs text-zinc-500">코드나 링크를 받은 사람은 로그인 후 바로 참여할 수 있어요.</p>
        </section>
      )}

      <section className="w-full text-left">
        <h2 className="mb-2 text-sm font-medium">멤버</h2>
        <ul className="flex flex-col gap-2">
          {members.map((m) => (
            <li key={m.user_id} className="flex items-center justify-between rounded-lg border border-zinc-300 px-4 py-3 dark:border-zinc-700">
              <span>{m.nickname}</span>
              <span className="text-xs text-zinc-500">
                {m.role === "owner" ? "만든 사람" : "멤버"}
                {m.user_id === userData.user.id ? " · 나" : ""}
              </span>
            </li>
          ))}
        </ul>
      </section>

      {isOwner && <p className="text-xs text-zinc-500">나들이 요청과 추천은 다음 단계에서 열려요.</p>}
    </>
  );
}

export default function GroupPage({ params }: PageProps<"/groups/[id]">) {
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col items-center gap-6 px-4 py-10">
      <Suspense fallback={<p className="text-sm text-zinc-500">불러오는 중…</p>}>
        <GroupDetail params={params} />
      </Suspense>
      <Link href="/groups" className="text-sm text-zinc-500 underline">내 그룹으로 돌아가기</Link>
    </main>
  );
}
