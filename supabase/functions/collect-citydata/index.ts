// Supabase Edge Function (Deno): 서울시 citydata 를 수집해 snapshots 에 저장한다.
// 로직은 collector.ts / parse.ts 에 있고(Node 테스트 대상), 이 파일은 환경 연결만 한다.
//
// 호출: pg_cron → pg_net 이 POST. --no-verify-jwt 로 배포하므로 x-collector-secret 헤더로 직접 인증한다.
// 필요한 시크릿: SEOUL_API_KEY, COLLECTOR_SECRET  (SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY 는 자동 주입)
// 선택: ?limit=N 으로 앞의 N곳만 수집(수동 시험용)

// @ts-nocheck — Deno 전역(Deno.env, Deno.serve)을 쓰며 Node 타입 검사 대상이 아니다.
import { createClient } from "@supabase/supabase-js";
import { collect } from "./collector.ts";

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

  const limit = Number(new URL(req.url).searchParams.get("limit")) || undefined;
  let query = supabase.from("places").select("id, area_cd").order("id");
  if (limit) query = query.limit(limit);
  const { data: places, error } = await query;
  if (error) return json({ error: `places: ${error.message}` }, 500);

  const result = await collect(places ?? [], {
    // 서울시 API 는 http 만 제공한다. 키가 URL 에 들어가므로 이 코드는 서버에서만 실행한다.
    fetchXml: async (areaCd) => {
      const url = `http://openapi.seoul.go.kr:8088/${apiKey}/xml/citydata/1/5/${encodeURIComponent(areaCd)}`;
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return await res.text();
      } catch (e) {
        // fetch 오류 메시지에는 요청 URL(= API 키)이 들어갈 수 있어 가린다.
        const msg = e instanceof Error ? e.message : String(e);
        throw new Error(msg.split(apiKey).join("***"));
      }
    },
    saveRows: async (rows) => {
      const { error } = await supabase
        .from("snapshots")
        .upsert(rows, { onConflict: "place_id,collected_at", ignoreDuplicates: true });
      if (error) throw new Error(`snapshots: ${error.message}`);
    },
    now: () => new Date(),
  });

  // 오류 메시지에 API 키가 섞이지 않도록 URL 은 로그에 남기지 않는다.
  console.log(JSON.stringify({ total: result.total, saved: result.saved, failed: result.failed.length }));
  return json(result, result.saved === 0 && result.total > 0 ? 502 : 200);
});

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}
