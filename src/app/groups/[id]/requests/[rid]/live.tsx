"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { createClient } from "@/lib/supabase/client";

/**
 * 같은 요청의 참여자가 조건을 입력하면(request_participants 변경) 화면을 새로 읽는다.
 * 이 컴포넌트는 아무것도 그리지 않는다. 변경 알림은 RLS 를 따르므로 그룹 멤버에게만 간다.
 */
export function RequestLive({ requestId }: { requestId: string }) {
  const router = useRouter();

  useEffect(() => {
    const supabase = createClient();
    const channel = supabase
      .channel(`request:${requestId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "request_participants", filter: `request_id=eq.${requestId}` },
        () => router.refresh(),
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [requestId, router]);

  return null;
}
