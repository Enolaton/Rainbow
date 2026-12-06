import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import type { PublicMember } from "@/lib/groups";
import { addDays, isUuid, MAX_DAYS_AHEAD, todayKst } from "@/lib/outings";
import { createClient } from "@/lib/supabase/server";
import { RequestForm } from "./form";

async function NewRequestContent({ params }: { params: PageProps<"/groups/[id]/requests/new">["params"] }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();

  const supabase = await createClient();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) redirect(`/login?next=${encodeURIComponent(`/groups/${id}/requests/new`)}`);

  const { data: group } = await supabase.from("groups").select("id, name, max_members").eq("id", id).maybeSingle();
  if (!group) notFound();
  const { data } = await supabase.rpc("group_members_public", { p_group_id: id });
  const members = (data ?? []) as PublicMember[];

  // 날짜 계산은 요청 시점 값이라 쿠키를 읽은 뒤에 한다.
  const today = todayKst();
  const maxGuests = Math.max(0, group.max_members - 1);

  return (
    <>
      <div className="text-center">
        <h1 className="text-2xl font-bold tracking-tight">나들이 요청</h1>
        <p className="mt-1 text-sm text-zinc-500">{group.name}</p>
      </div>
      <RequestForm
        groupId={id}
        members={members}
        myId={userData.user.id}
        minDate={today}
        maxDate={addDays(today, MAX_DAYS_AHEAD)}
        maxGuests={maxGuests}
      />
      <Link href={`/groups/${id}`} className="text-sm text-zinc-500 underline">그룹으로 돌아가기</Link>
    </>
  );
}

export default function NewRequestPage({ params }: PageProps<"/groups/[id]/requests/new">) {
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col items-center gap-6 px-4 py-10">
      <Suspense fallback={<p className="text-sm text-zinc-500">불러오는 중…</p>}>
        <NewRequestContent params={params} />
      </Suspense>
    </main>
  );
}
