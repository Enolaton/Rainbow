"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { createClient } from "@/lib/supabase/client";

/**
 * 같은 요청의 참여자가 조건을 입력하거나, 항목이 열리고 정해지거나, 카드 반응 수가 바뀌면 화면을 새로 읽는다.
 * 이 컴포넌트는 아무것도 그리지 않는다. 변경 알림은 RLS 를 따르므로 그룹 멤버에게만 간다.
 */
export function RequestLive({ requestId, myId }: { requestId: string; myId: string }) {
  const router = useRouter();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const supabase = createClient();
    // 변경이 몰려 와도 화면은 한 번만 새로 읽는다(카드 반응마다 모두의 화면을 읽으면 느려진다).
    const refresh = () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => router.refresh(), 1500);
    };
    const channel = supabase
      .channel(`request:${requestId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "request_participants", filter: `request_id=eq.${requestId}` }, refresh)
      // 항목이 열리거나 정해지면(상태 변화) 모두의 화면이 바뀐다.
      .on("postgres_changes", { event: "*", schema: "public", table: "outing_items", filter: `request_id=eq.${requestId}` }, refresh)
      // 투표자별 반응 수(진행 상황). 행은 RLS 로 그룹원에게만 오고, 다른 요청의 변경은 화면에서 걸러진다.
      // 내 반응은 카드 화면이 저장을 마친 뒤 직접 새로 읽으므로 여기서는 다른 사람의 변경만 따른다.
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "item_voters" }, (payload) => {
        if ((payload.new as { user_id?: string } | null)?.user_id !== myId) refresh();
      })
      .subscribe();
    return () => {
      if (timer.current) clearTimeout(timer.current);
      void supabase.removeChannel(channel);
    };
  }, [requestId, myId, router]);

  return null;
}
