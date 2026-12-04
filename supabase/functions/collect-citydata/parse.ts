// 서울시 실시간 도시데이터(citydata) XML 응답 → snapshots 행으로 변환한다.
//
// 응답 1건은 약 190KB(도로·주차장·지하철·충전소 포함)지만 추천에는 인구(LIVE_PPLTN_STTS),
// 날씨(WEATHER_STTS), 상권·결제(LIVE_CMRCL_STTS) 블록만 쓴다. 나머지는 버린다.
//
// 응답 구조 (2026-12-04 실제 응답으로 확인)
//   - 목록 블록은 같은 이름의 요소가 한 번 더 감싼다: <FCST24HOURS><FCST24HOURS>…</FCST24HOURS>…</FCST24HOURS>
//   - 값이 없으면 빈 요소(<NEWS_LIST/>)이고, 날씨의 강수량은 "-" 로 온다.
//   - 시각은 "2026-12-04 10:40", "20261204 1050", "202612040900" 등 형식이 섞여 있고 모두 KST 다.
//
// 이 파일은 Deno(Edge Function)와 Node(테스트) 양쪽에서 쓰므로 런타임 전용 API 를 쓰지 않는다.

import { XMLParser } from "fast-xml-parser";

type Node = Record<string, unknown>;

/** citydata 가 돌려준 오류 코드(INFO-200, ERROR-500 등)나 응답 형식 오류. */
export class CityDataError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(`${code}: ${message}`);
    this.name = "CityDataError";
    this.code = code;
  }
}

export interface SnapshotFields {
  // 혼잡도
  congest_lvl: string | null;
  congest_msg: string | null;
  ppltn_min: number | null;
  ppltn_max: number | null;
  ppltn_age_rate: Record<string, number | null> | null;
  male_rate: number | null;
  female_rate: number | null;
  congest_fcst: { time: string | null; lvl: string | null; min: number | null; max: number | null }[] | null;
  ppltn_at: string | null;
  // 날씨
  temp: number | null;
  humidity: number | null;
  precipitation: number | null;
  precpt_type: string | null;
  pcp_msg: string | null;
  pm25: number | null;
  pm10: number | null;
  air_idx: string | null;
  uv_index_lvl: string | null;
  sunset: string | null;
  weather_alerts: { type: string | null; stress: string | null; announced_at: string | null; command: string | null; cancel_yn: string | null; msg: string | null }[] | null;
  fcst24: { dt: string | null; temp: number | null; rain_chance: number | null; precpt_type: string | null; sky: string | null }[] | null;
  weather_at: string | null;
  // 상권·결제 (신한카드 내국인)
  cmrcl_lvl: string | null;
  pay_cnt: number | null;
  pay_amt_min: number | null;
  pay_amt_max: number | null;
  cmrcl_age_rate: Record<string, number | null> | null;
  cmrcl_male_rate: number | null;
  cmrcl_female_rate: number | null;
  cmrcl_by_category:
    | { lrg: string | null; mid: string | null; lvl: string | null; cnt: number | null; amt_min: number | null; amt_max: number | null; mct_cnt: number | null }[]
    | null;
  cmrcl_at: string | null;
}

export interface ParsedCityData {
  areaCd: string;
  areaNm: string | null;
  snapshot: SnapshotFields;
}

const parser = new XMLParser({ ignoreAttributes: true, parseTagValue: false, trimValues: true });

const isNode = (v: unknown): v is Node => typeof v === "object" && v !== null && !Array.isArray(v);

/** 빈 문자열과 "-"(값 없음)는 null. */
function text(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t === "" || t === "-" ? null : t;
}

function num(v: unknown): number | null {
  const t = text(v);
  if (t === null) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/** "2026-12-04 10:40" · "20261204 1050" · "202612040900" → "2026-12-04T10:40:00+09:00" */
function kst(v: unknown): string | null {
  const t = text(v);
  if (t === null) return null;
  const m = t.match(/^(\d{4})-?(\d{2})-?(\d{2})[ T]?(\d{2}):?(\d{2})$/);
  return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:00+09:00` : null;
}

/** parent[tag] 가 같은 이름으로 한 번 더 감싸고 있으면 벗기고, 항목 배열로 돌려준다. */
function items(parent: unknown, tag: string): Node[] {
  if (!isNode(parent)) return [];
  let v: unknown = parent[tag];
  if (isNode(v) && tag in v) v = v[tag];
  const list = Array.isArray(v) ? v : v === undefined ? [] : [v];
  return list.filter(isNode);
}

function rates(n: Node | undefined, prefix: string, keys: string[]): Record<string, number | null> | null {
  if (!n) return null;
  const out: Record<string, number | null> = {};
  let any = false;
  for (const k of keys) {
    const value = num(n[`${prefix}${k}`]);
    out[k] = value;
    if (value !== null) any = true;
  }
  return any ? out : null;
}

function resultOf(node: unknown): { code: string | null; message: string | null } | null {
  if (!isNode(node)) return null;
  const r = node["RESULT"];
  if (!isNode(r)) return null;
  return { code: text(r["RESULT.CODE"] ?? r["CODE"]), message: text(r["RESULT.MESSAGE"] ?? r["MESSAGE"]) };
}

export function parseCityData(xml: string): ParsedCityData {
  if (xml.trim() === "") throw new CityDataError("EMPTY", "빈 응답");

  let doc: Node;
  try {
    doc = parser.parse(xml) as Node;
  } catch (e) {
    throw new CityDataError("BAD_XML", e instanceof Error ? e.message : "XML 파싱 실패");
  }

  const root = isNode(doc["SeoulRtd.citydata"]) ? (doc["SeoulRtd.citydata"] as Node) : doc;
  const result = resultOf(root) ?? resultOf(doc);
  if (!result || result.code === null) {
    throw new CityDataError("BAD_FORMAT", "응답에서 결과 코드를 찾을 수 없습니다.");
  }
  if (result.code !== "INFO-000") {
    throw new CityDataError(result.code, result.message ?? "citydata 오류");
  }

  const city = items(root, "CITYDATA")[0];
  if (!city) throw new CityDataError("BAD_FORMAT", "CITYDATA 블록이 없습니다.");
  const areaCd = text(city["AREA_CD"]);
  if (!areaCd) throw new CityDataError("BAD_FORMAT", "AREA_CD 가 없습니다.");

  // ---- 혼잡도 ----
  const ppltn = items(city, "LIVE_PPLTN_STTS")[0];
  const fcstList = ppltn ? items(ppltn, "FCST_PPLTN") : [];

  // ---- 날씨 ----
  const weather = items(city, "WEATHER_STTS")[0];

  // ---- 상권·결제: 이 블록은 같은 이름으로 감싸지 않는다 ----
  const cm = isNode(city["LIVE_CMRCL_STTS"]) ? (city["LIVE_CMRCL_STTS"] as Node) : undefined;

  const snapshot: SnapshotFields = {
    congest_lvl: text(ppltn?.["AREA_CONGEST_LVL"]),
    congest_msg: text(ppltn?.["AREA_CONGEST_MSG"]),
    ppltn_min: num(ppltn?.["AREA_PPLTN_MIN"]),
    ppltn_max: num(ppltn?.["AREA_PPLTN_MAX"]),
    ppltn_age_rate: rates(ppltn, "PPLTN_RATE_", ["0", "10", "20", "30", "40", "50", "60", "70"]),
    male_rate: num(ppltn?.["MALE_PPLTN_RATE"]),
    female_rate: num(ppltn?.["FEMALE_PPLTN_RATE"]),
    congest_fcst: ppltn
      ? fcstList.map((f) => ({
          time: kst(f["FCST_TIME"]),
          lvl: text(f["FCST_CONGEST_LVL"]),
          min: num(f["FCST_PPLTN_MIN"]),
          max: num(f["FCST_PPLTN_MAX"]),
        }))
      : null,
    ppltn_at: kst(ppltn?.["PPLTN_TIME"]),

    temp: num(weather?.["TEMP"]),
    humidity: num(weather?.["HUMIDITY"]),
    precipitation: num(weather?.["PRECIPITATION"]),
    precpt_type: text(weather?.["PRECPT_TYPE"]),
    pcp_msg: text(weather?.["PCP_MSG"]),
    pm25: num(weather?.["PM25"]),
    pm10: num(weather?.["PM10"]),
    air_idx: text(weather?.["AIR_IDX"]),
    uv_index_lvl: text(weather?.["UV_INDEX_LVL"]),
    sunset: text(weather?.["SUNSET"]),
    // NEWS_LIST 항목 구조는 명세(WARN_VAL, WARN_STRESS …)를 따랐다. 실제 특보가 있는 응답은 아직 확인하지 못했다.
    weather_alerts: weather
      ? items(weather, "NEWS_LIST").map((a) => ({
          type: text(a["WARN_VAL"]),
          stress: text(a["WARN_STRESS"]),
          announced_at: text(a["ANNOUNCE_TIME"]),
          command: text(a["COMMAND"]),
          cancel_yn: text(a["CANCEL_YN"]),
          msg: text(a["WARN_MSG"]),
        }))
      : null,
    fcst24: weather
      ? items(weather, "FCST24HOURS").map((f) => ({
          dt: kst(f["FCST_DT"]),
          temp: num(f["TEMP"]),
          rain_chance: num(f["RAIN_CHANCE"]),
          precpt_type: text(f["PRECPT_TYPE"]),
          sky: text(f["SKY_STTS"]),
        }))
      : null,
    weather_at: kst(weather?.["WEATHER_TIME"]),

    cmrcl_lvl: text(cm?.["AREA_CMRCL_LVL"]),
    pay_cnt: num(cm?.["AREA_SH_PAYMENT_CNT"]),
    pay_amt_min: num(cm?.["AREA_SH_PAYMENT_AMT_MIN"]),
    pay_amt_max: num(cm?.["AREA_SH_PAYMENT_AMT_MAX"]),
    cmrcl_age_rate: remapAgeRates(cm),
    cmrcl_male_rate: num(cm?.["CMRCL_MALE_RATE"]),
    cmrcl_female_rate: num(cm?.["CMRCL_FEMALE_RATE"]),
    cmrcl_by_category: cm
      ? items(cm, "CMRCL_RSB").map((c) => ({
          lrg: text(c["RSB_LRG_CTGR"]),
          mid: text(c["RSB_MID_CTGR"]),
          lvl: text(c["RSB_PAYMENT_LVL"]),
          cnt: num(c["RSB_SH_PAYMENT_CNT"]),
          amt_min: num(c["RSB_SH_PAYMENT_AMT_MIN"]),
          amt_max: num(c["RSB_SH_PAYMENT_AMT_MAX"]),
          mct_cnt: num(c["RSB_MCT_CNT"]),
        }))
      : null,
    cmrcl_at: kst(cm?.["CMRCL_TIME"]),
  };

  return { areaCd, areaNm: text(city["AREA_NM"]), snapshot };
}

/** CMRCL_10_RATE … CMRCL_60_RATE → {"10":…,"60":…} */
function remapAgeRates(cm: Node | undefined): Record<string, number | null> | null {
  if (!cm) return null;
  const out: Record<string, number | null> = {};
  let any = false;
  for (const age of ["10", "20", "30", "40", "50", "60"]) {
    const value = num(cm[`CMRCL_${age}_RATE`]);
    out[age] = value;
    if (value !== null) any = true;
  }
  return any ? out : null;
}
