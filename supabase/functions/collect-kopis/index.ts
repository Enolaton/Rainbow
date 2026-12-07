// Supabase Edge Function (Deno): KOPIS 서울 공연을 수집해 events 에 저장한다.
// 로직은 collector.ts / parse.ts 에 있고(Node 테스트 대상), 이 파일은 환경 연결만 한다.
//
// 호출: pg_cron → pg_net 이 POST. --no-verify-jwt 로 배포하므로 x-collector-secret 헤더로 직접 인증한다.
// 필요한 시크릿: KOPIS_API_KEY, COLLECTOR_SECRET  (SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY 는 자동 주입)

// @ts-nocheck — Deno 전역(Deno.env, Deno.serve)을 쓰며 Node 타입 검사 대상이 아니다.
import { createClient } from "@supabase/supabase-js";
import { collectKopis } from "./collector.ts";
import { parseDbs, type Fields } from "./parse.ts";

const BASE = "http://www.kopis.or.kr/openApi/restful";

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);

  const secret = Deno.env.get("COLLECTOR_SECRET");
  if (!secret || req.headers.get("x-collector-secret") !== secret) {
    return json({ error: "unauthorized" }, 401);
  }

  const apiKey = Deno.env.get("KOPIS_API_KEY");
  if (!apiKey) return json({ error: "KOPIS_API_KEY is not set" }, 500);

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    { auth: { persistSession: false } },
  );

  // KOPIS 는 기본 요청 도구의 User-Agent 를 HTTP 400 으로 거부한다(2026-12-07 확인). 브라우저 형태의 값을 보낸다.
  async function get(path: string, params: Record<string, string | number> = {}): Promise<Fields[]> {
    const url = new URL(`${BASE}/${path}`);
    url.searchParams.set("service", apiKey);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
    try {
      const res = await fetch(url, { headers: { "user-agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(20_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return parseDbs(await res.text());
    } catch (e) {
      // 오류 메시지에는 요청 URL(= API 키)이 들어갈 수 있어 가린다.
      const msg = e instanceof Error ? e.message : String(e);
      throw new Error(msg.split(apiKey).join("***"));
    }
  }

  const result = await collectKopis({
    fetchList: (from, to, page) => get("pblprfr", { stdate: from, eddate: to, cpage: page, rows: 100, signgucode: 11 }),
    fetchDetail: async (id) => (await get(`pblprfr/${encodeURIComponent(id)}`))[0] ?? null,
    fetchVenue: async (id) => (await get(`prfplc/${encodeURIComponent(id)}`))[0] ?? null,
    loadPlaces: async () => {
      const { data, error } = await supabase.from("places").select("area_cd, lat, lng");
      if (error) throw new Error(`places: ${error.message}`);
      return data ?? [];
    },
    loadKnown: async () => {
      const known = new Map();
      for (let from = 0; ; from += 1000) {
        const { data, error } = await supabase
          .from("events")
          .select("source_id, lat")
          .eq("source", "kopis")
          .range(from, from + 999);
        if (error) throw new Error(`events: ${error.message}`);
        for (const e of data ?? []) known.set(e.source_id, { lat: e.lat });
        if ((data ?? []).length < 1000) break;
      }
      return known;
    },
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    saveFull: (rows) => upsert(rows),
    saveRefresh: (rows) => upsert(rows),
    // 서울 기준 오늘 날짜(UTC+9)
    today: () => new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10),
    now: () => new Date(),
  });

  async function upsert(rows) {
    for (let i = 0; i < rows.length; i += 500) {
      const { error } = await supabase.from("events").upsert(rows.slice(i, i + 500), { onConflict: "source,source_id" });
      if (error) throw new Error(`events: ${error.message}`);
    }
  }

  console.log(JSON.stringify({ ...result, failedPages: result.failedPages.length }));
  return json(result, result.saved + result.refreshed === 0 && result.failedPages.length > 0 ? 502 : 200);
});

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}
