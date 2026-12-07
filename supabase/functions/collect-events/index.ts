// Supabase Edge Function (Deno): 서울시 문화행사 정보를 수집해 events 에 저장한다.
// 로직은 collector.ts / parse.ts 에 있고(Node 테스트 대상), 이 파일은 환경 연결만 한다.
//
// 호출: pg_cron → pg_net 이 POST. --no-verify-jwt 로 배포하므로 x-collector-secret 헤더로 직접 인증한다.
// 필요한 시크릿: SEOUL_API_KEY, COLLECTOR_SECRET  (SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY 는 자동 주입)

// @ts-nocheck — Deno 전역(Deno.env, Deno.serve)을 쓰며 Node 타입 검사 대상이 아니다.
import { createClient } from "@supabase/supabase-js";
import { collectEvents } from "./collector.ts";
import { parseEventPage } from "./parse.ts";

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);

  const secret = Deno.env.get("COLLECTOR_SECRET");
  if (!secret || req.headers.get("x-collector-secret") !== secret) {
    return json({ error: "unauthorized" }, 401);
  }

  const apiKey = Deno.env.get("SEOUL_API_KEY");
  if (!apiKey) return json({ error: "SEOUL_API_KEY is not set" }, 500);

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    { auth: { persistSession: false } },
  );

  const result = await collectEvents({
    // 서울시 API 는 http 만 제공한다. 키가 URL 에 들어가므로 이 코드는 서버에서만 실행한다.
    fetchPage: async (start, end) => {
      const url = `http://openapi.seoul.go.kr:8088/${apiKey}/json/culturalEventInfo/${start}/${end}/`;
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return parseEventPage(await res.json());
      } catch (e) {
        // fetch 오류 메시지에는 요청 URL(= API 키)이 들어갈 수 있어 가린다.
        const msg = e instanceof Error ? e.message : String(e);
        throw new Error(msg.split(apiKey).join("***"));
      }
    },
    loadPlaces: async () => {
      const { data, error } = await supabase.from("places").select("area_cd, lat, lng");
      if (error) throw new Error(`places: ${error.message}`);
      return data ?? [];
    },
    saveRows: async (rows) => {
      for (let i = 0; i < rows.length; i += 500) {
        const { error } = await supabase
          .from("events")
          .upsert(rows.slice(i, i + 500), { onConflict: "source,source_id" });
        if (error) throw new Error(`events: ${error.message}`);
      }
    },
    // 서울 기준 오늘 날짜(UTC+9)
    today: () => new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10),
    now: () => new Date(),
  });

  console.log(JSON.stringify({ ...result, failedPages: result.failedPages.length }));
  return json(result, result.saved === 0 && result.failedPages.length > 0 ? 502 : 200);
});

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}
