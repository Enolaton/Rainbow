// Supabase Edge Function (Deno): TourAPI 서울 행사를 수집해 events 에 저장한다.
// 로직은 collector.ts / parse.ts 에 있고(Node 테스트 대상), 이 파일은 환경 연결만 한다.
//
// 호출: pg_cron → pg_net 이 POST. --no-verify-jwt 로 배포하므로 x-collector-secret 헤더로 직접 인증한다.
// 필요한 시크릿: TOURAPI_KEY, COLLECTOR_SECRET  (SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY 는 자동 주입)

// @ts-nocheck — Deno 전역(Deno.env, Deno.serve)을 쓰며 Node 타입 검사 대상이 아니다.
import { createClient } from "@supabase/supabase-js";
import { collectTourApi } from "./collector.ts";
import { parsePage } from "./parse.ts";

const BASE = "https://apis.data.go.kr/B551011/KorService2/searchFestival2";

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);

  const secret = Deno.env.get("COLLECTOR_SECRET");
  if (!secret || req.headers.get("x-collector-secret") !== secret) {
    return json({ error: "unauthorized" }, 401);
  }

  const apiKey = Deno.env.get("TOURAPI_KEY");
  if (!apiKey) return json({ error: "TOURAPI_KEY is not set" }, 500);

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    { auth: { persistSession: false } },
  );

  const result = await collectTourApi({
    fetchPage: async (from, page, size) => {
      const url = new URL(BASE);
      // 일반(디코딩) 인증키를 그대로 넣으면 URLSearchParams 가 알아서 인코딩한다.
      url.searchParams.set("serviceKey", apiKey);
      for (const [k, v] of Object.entries({
        MobileOS: "ETC", MobileApp: "moojigae", _type: "json",
        eventStartDate: from, lDongRegnCd: "11", numOfRows: size, pageNo: page,
      })) url.searchParams.set(k, String(v));
      try {
        const res = await fetch(url, { headers: { "user-agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(20_000) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return parsePage(await res.json());
      } catch (e) {
        // 오류 메시지에는 요청 URL(= API 키)이 들어갈 수 있어 가린다.
        const msg = e instanceof Error ? e.message : String(e);
        throw new Error(msg.split(apiKey).join("***").split(encodeURIComponent(apiKey)).join("***"));
      }
    },
    loadPlaces: async () => {
      const { data, error } = await supabase.from("places").select("area_cd, lat, lng");
      if (error) throw new Error(`places: ${error.message}`);
      return data ?? [];
    },
    saveRows: async (rows) => {
      for (let i = 0; i < rows.length; i += 500) {
        const { error } = await supabase.from("events").upsert(rows.slice(i, i + 500), { onConflict: "source,source_id" });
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
