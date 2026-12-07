// 추천 점수 엔진. 머신러닝 대신 설명 가능한 가중합을 쓴다.
//   S = w1·C + w2·A + w3·P + w4·D + w5·W + w6·B   (모두 0~1)
//   C 혼잡도, A 참여자 연령대 소비 비중, P 취향·기분·목적, D 이동 적합도, W 날씨, B 예산
// Next 의존성이 없는 순수 함수라 테스트할 수 있다. 데이터 읽기·API 호출은 recommend-run.ts 가 맡는다.

import { travelFit, travelScore, type Tolerance, type TravelFit } from "./travel.ts";

export type GroupType = "family" | "friends" | "date" | "solo";
export type PartKey = "C" | "A" | "P" | "D" | "W" | "B";
export type Weights = Record<PartKey, number>;

/** 그룹 유형별 기본 가중치(시작값). 실제 계산에는 선택된 조건에 따라 adjustWeights 가 조정한 값을 쓴다. */
export const WEIGHTS: Record<GroupType, Weights> = {
  solo: { C: 0.2, A: 0.25, P: 0.3, D: 0.05, W: 0.1, B: 0.1 },
  date: { C: 0.25, A: 0.2, P: 0.2, D: 0.15, W: 0.1, B: 0.1 },
  friends: { C: 0.15, A: 0.25, P: 0.2, D: 0.2, W: 0.1, B: 0.1 },
  family: { C: 0.25, A: 0.2, P: 0.25, D: 0.1, W: 0.15, B: 0.05 },
};

export const PART_LABEL: Record<PartKey, string> = {
  C: "혼잡도",
  A: "연령대 소비",
  P: "취향·기분",
  D: "이동",
  W: "날씨",
  B: "예산",
};

export interface CommerceCategory {
  cnt?: number;
  lrg?: string;
  mid?: string;
}

export interface PlaceInfo {
  id: number;
  name: string;
  category: string | null;
  tags: string[];
  congest_lvl: string | null;
  cmrcl_age_rate: Record<string, number> | null;
  cmrcl_by_category: CommerceCategory[] | null;
  pay_cnt: number | null;
  pay_amt_min: number | null;
  pay_amt_max: number | null;
  temp: number | null;
  precipitation: number | null;
  precpt_type: string | null;
  pm10: number | null;
  pm25: number | null;
  air_idx: string | null;
  weather_alerts: unknown[] | null;
}

export interface Person {
  id: string;
  /** "10"~"60": 소비 비율 키와 같은 10년 단위 연령대 */
  age_band: string;
  likes: string[];
  dislikes: string[];
  mood: string;
  tolerance: Tolerance;
}

/** 후보 장소별·참여자별 이동시간(분). 조회에 실패한 쌍은 null. */
export type TravelMatrix = Record<number, Record<string, number | null>>;

export interface EngineInput {
  groupType: GroupType;
  budgetBand: number;
  purpose: "food" | "play" | "both";
  people: Person[];
  places: PlaceInfo[];
  travel?: TravelMatrix;
}

export interface Scored {
  place_id: number;
  name: string;
  category: string | null;
  score: number;
  parts: Partial<Record<PartKey, number>>;
  reasons: string[];
  congest_lvl: string | null;
  /** 가장 오래 걸리는 사람의 이동시간(분). 이동 정보가 없으면 null */
  max_minutes: number | null;
}

/** 선택한 조건 때문에 어떤 항목의 비중을 바꿨는지. 개인별 정보는 담지 않고 결과와 함께 모두에게 보인다. */
export interface WeightAdjustment {
  part: PartKey;
  /** 기본 비중에 곱한 값(1보다 크면 높인 것) */
  factor: number;
  reason: string;
}

export interface EngineResult {
  ranked: Scored[];
  weights: Weights;
  adjustments: WeightAdjustment[];
  /** 점수식에 실제로 쓴 항목 */
  used: PartKey[];
  excluded: { weather: number; dislike: number; travel: number };
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const round2 = (v: number) => Math.round(v * 100) / 100;
const mean = (xs: number[]) => (xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length);

// ---------------------------------------------------------------- C 혼잡도

const CONGEST_INDEX: Record<string, number> = { 여유: 0, 보통: 1, "약간 붐빔": 2, 붐빔: 3 };

/** 1 − 단계/3. 알 수 없으면 null. */
export function congestionScore(level: string | null): number | null {
  if (level === null || !(level in CONGEST_INDEX)) return null;
  return 1 - CONGEST_INDEX[level] / 3;
}

// ---------------------------------------------------------------- A 연령대 소비

/** 출생연도 → "10"~"60". 소비 비율 데이터가 60대까지라 그 이상은 "60", 10대 미만은 "10"으로 묶는다. */
export function ageBandOf(birthYear: number, nowYear: number): string {
  const age = nowYear - birthYear;
  const band = Math.min(60, Math.max(10, Math.floor(age / 10) * 10));
  return String(band);
}

// ---------------------------------------------------------------- P 취향·기분·목적

function share(cats: CommerceCategory[] | null, match: (c: CommerceCategory) => boolean): number | null {
  if (!cats || cats.length === 0) return null;
  const total = cats.reduce((a, c) => a + (c.cnt ?? 0), 0);
  if (total <= 0) return null;
  return cats.filter(match).reduce((a, c) => a + (c.cnt ?? 0), 0) / total;
}

const has = (v: string | undefined, word: string) => (v ?? "").includes(word);
const UNKNOWN_AFFINITY = 0.3;

/**
 * 취향 항목(INTERESTS)이 이 장소와 얼마나 맞는지 0~1. 장소 분류·수동 태그와 업종별 결제 건수 비중으로 어림한다.
 * 태그가 아직 적어 대부분 결제 비중에서 나오며, 근거가 없으면 낮은 기본값을 쓴다.
 */
export function affinity(interest: string, place: PlaceInfo): number {
  const tagged = (word: string) => place.tags.some((t) => t.includes(word));
  const cats = place.cmrcl_by_category;
  const fromShare = (match: (c: CommerceCategory) => boolean, full: number) => {
    const s = share(cats, match);
    return s === null ? UNKNOWN_AFFINITY : clamp01(s / full);
  };
  switch (interest) {
    case "공원·산책":
      return place.category === "공원" || tagged("공원") ? 1 : 0.2;
    case "전시·미술관":
    case "서점·도서관":
      return place.category === "고궁·문화유산" || tagged("전시") || tagged("문화") ? 0.9 : 0.25;
    case "야경":
      return tagged("야경") ? 1 : 0.3;
    case "카페":
      return fromShare((c) => has(c.mid, "커피"), 0.2);
    case "맛집":
      return fromShare((c) => has(c.lrg, "음식"), 0.5);
    case "쇼핑":
      return fromShare((c) => has(c.lrg, "유통") || has(c.lrg, "패션") || has(c.lrg, "쇼핑"), 0.3);
    case "영화·공연":
    case "액티비티":
    case "체험·공방":
      return fromShare((c) => has(c.lrg, "여가") || has(c.lrg, "오락"), 0.12);
    default:
      return UNKNOWN_AFFINITY;
  }
}

/** 오늘의 기분과 장소의 어울림 0~1. */
export function moodScore(mood: string, place: PlaceInfo): number {
  const congest = congestionScore(place.congest_lvl) ?? 0.5;
  switch (mood) {
    case "calm":
      return clamp01(0.6 * congest + 0.4 * (place.category === "공원" || place.category === "고궁·문화유산" ? 1 : 0.3));
    case "lively":
      return clamp01(0.5 * (1 - congest) + 0.5 * (place.category === "발달상권" || place.category === "관광특구" ? 1 : 0.3));
    case "food":
      return affinity("맛집", place);
    default:
      return 0.5; // 새로운 경험: 행사 데이터가 붙기 전까지는 중립
  }
}

function purposeScore(purpose: EngineInput["purpose"], place: PlaceInfo): number {
  const food = affinity("맛집", place);
  const play = Math.max(affinity("액티비티", place), affinity("공원·산책", place), affinity("전시·미술관", place));
  return purpose === "food" ? food : purpose === "play" ? play : (food + play) / 2;
}

/** 한 사람의 취향 점수: 좋아하는 것이 맞을수록 높고, 피하고 싶은 것이 강하게 맞으면 깎는다. */
function personPreference(p: Person, place: PlaceInfo): number {
  const likes = p.likes.length ? mean(p.likes.map((i) => affinity(i, place))) : 0.5;
  const dislikes = p.dislikes.length ? mean(p.dislikes.map((i) => affinity(i, place))) : 0;
  return clamp01(likes - 0.5 * dislikes);
}

/** 한 명이라도 피하고 싶은 것이 이 장소의 뚜렷한 특징이면 후보에서 뺀다. */
export const DISLIKE_VETO = 0.7;

export function vetoedBy(people: Person[], place: PlaceInfo): Person | null {
  return people.find((p) => p.dislikes.some((i) => affinity(i, place) >= DISLIKE_VETO)) ?? null;
}

// ---------------------------------------------------------------- W 날씨

export function isOutdoor(place: PlaceInfo): boolean {
  return place.category === "공원" || place.category === "고궁·문화유산" || place.tags.some((t) => t.includes("야외"));
}

/** 비·눈·기상특보·미세먼지 나쁨이면 야외 장소를 제외한다. */
export function weatherBlocked(place: PlaceInfo): string | null {
  if (!isOutdoor(place)) return null;
  const type = place.precpt_type;
  if ((type && type !== "없음") || (place.precipitation ?? 0) > 0) return "비·눈이 와요";
  if (place.weather_alerts && place.weather_alerts.length > 0) return "기상특보가 있어요";
  if ((place.pm10 ?? 0) > 80 || (place.pm25 ?? 0) > 35 || /나쁨/.test(place.air_idx ?? "")) return "미세먼지가 나빠요";
  return null;
}

export function weatherScore(place: PlaceInfo): number {
  if (!isOutdoor(place)) return 0.8; // 실내 중심은 날씨 영향이 적다
  if (place.temp === null) return 0.7;
  const dist = place.temp < 12 ? 12 - place.temp : place.temp > 26 ? place.temp - 26 : 0;
  return clamp01(1 - dist / 15);
}

// ---------------------------------------------------------------- B 예산

/** 예산대별 1인 상한(원). profile.ts 의 BUDGET_BANDS 와 같은 구간이다. */
export const BUDGET_CAP: Record<number, number> = { 1: 30000, 2: 60000, 3: 100000, 4: 200000 };

/** 결제 1건당 평균 금액(원). 결제 정보가 없으면 null. */
export function ticketOf(place: PlaceInfo): number | null {
  const { pay_cnt, pay_amt_min, pay_amt_max } = place;
  if (!pay_cnt || pay_cnt <= 0 || pay_amt_min === null || pay_amt_max === null) return null;
  return (pay_amt_min + pay_amt_max) / 2 / pay_cnt;
}

export function budgetScore(place: PlaceInfo, band: number): number | null {
  const ticket = ticketOf(place);
  const cap = BUDGET_CAP[band];
  if (ticket === null || !cap) return null;
  return ticket <= cap ? 1 : clamp01(1 - (ticket - cap) / cap);
}

// ---------------------------------------------------------------- 조건에 따른 가중치 조정

const sumOf = (w: Weights) => (Object.values(w) as number[]).reduce((a, b) => a + b, 0);

/**
 * 그룹 유형별 기본 가중치에, 이번에 선택된 조건에 따라 항목별 배수를 곱하고 합이 1 이 되게 다시 맞춘다.
 * 조건이 모두 평범하면 기본값 그대로다. 이유 문장은 개인을 가리키지 않는다(결과는 그룹원 모두와 공유 링크로 보인다).
 *   이동 D   이동 허용도가 '적게'인 사람이 있으면 ×1.5, 모두 '상관없음'이면 ×0.5
 *   예산 B   예산대 1(3만원 이하)이면 ×1.5, 3 이상(10만원 이상)이면 ×0.6
 *   취향 P   아무도 취향을 고르지 않았으면 ×0.6, 한 명당 평균 4개 이상 골랐으면 ×1.3
 *   혼잡 C   '한적하게'를 고른 사람이 있으면 ×1.4, 모두 '활기차게'면 ×0.6
 *   연령 A   참여자 연령대가 20년 이상 벌어지면 ×1.3
 *   날씨 W   식사 위주(purpose = food)면 ×0.7
 */
export function adjustWeights(input: Pick<EngineInput, "groupType" | "budgetBand" | "purpose" | "people">): {
  weights: Weights;
  adjustments: WeightAdjustment[];
} {
  const { groupType, budgetBand, purpose, people } = input;
  const factor: Partial<Record<PartKey, { f: number; reason: string }>> = {};

  if (people.some((p) => p.tolerance === "little")) factor.D = { f: 1.5, reason: "이동을 적게 하고 싶은 조건이 있어 이동 비중을 높였어요." };
  else if (people.length > 0 && people.every((p) => p.tolerance === "any")) factor.D = { f: 0.5, reason: "모두 이동이 상관없어 이동 비중을 낮췄어요." };

  if (budgetBand <= 1) factor.B = { f: 1.5, reason: "예산 한도가 낮아 예산 비중을 높였어요." };
  else if (budgetBand >= 3) factor.B = { f: 0.6, reason: "예산이 넉넉해 예산 비중을 낮췄어요." };

  const picked = people.map((p) => p.likes.length + p.dislikes.length);
  if (people.length > 0 && picked.every((n) => n === 0)) factor.P = { f: 0.6, reason: "고른 취향이 없어 취향 비중을 낮췄어요." };
  else if (people.length > 0 && mean(picked) >= 4) factor.P = { f: 1.3, reason: "취향을 자세히 골라 취향 비중을 높였어요." };

  if (people.some((p) => p.mood === "calm")) factor.C = { f: 1.4, reason: "한적한 곳을 원하는 조건이 있어 혼잡도 비중을 높였어요." };
  else if (people.length > 0 && people.every((p) => p.mood === "lively")) factor.C = { f: 0.6, reason: "모두 활기찬 곳을 원해 혼잡도 비중을 낮췄어요." };

  const bands = people.map((p) => Number(p.age_band)).filter(Number.isFinite);
  if (bands.length > 1 && Math.max(...bands) - Math.min(...bands) >= 20) factor.A = { f: 1.3, reason: "연령대가 다양해 연령대 소비 비중을 높였어요." };

  if (purpose === "food") factor.W = { f: 0.7, reason: "식사가 중심이라 날씨 비중을 낮췄어요." };

  const base = WEIGHTS[groupType];
  const scaled = { ...base };
  for (const k of Object.keys(factor) as PartKey[]) scaled[k] = base[k] * (factor[k]?.f ?? 1);
  const total = sumOf(scaled);
  const weights = { ...scaled };
  for (const k of Object.keys(weights) as PartKey[]) weights[k] = Math.round((scaled[k] / total) * 1000) / 1000;

  const adjustments = (Object.keys(factor) as PartKey[]).map((part) => ({ part, factor: factor[part]!.f, reason: factor[part]!.reason }));
  return { weights, adjustments };
}

// ---------------------------------------------------------------- 점수 계산

type RawParts = { C: number | null; A: number | null; P: number; W: number; B: number | null };

function minMax(values: (number | null)[]): (v: number | null) => number | null {
  const nums = values.filter((v): v is number => v !== null);
  if (nums.length === 0) return () => null;
  const lo = Math.min(...nums);
  const hi = Math.max(...nums);
  return (v) => (v === null ? null : hi === lo ? 0.5 : (v - lo) / (hi - lo));
}

export function scorePlaces(input: EngineInput): EngineResult {
  const { people, groupType, budgetBand, purpose } = input;
  const { weights, adjustments } = adjustWeights({ groupType, budgetBand, purpose, people });
  const excluded = { weather: 0, dislike: 0, travel: 0 };

  // 1) 필터: 날씨, 비선호, (이동 정보가 있으면) '적게 움직임' 허용 시간 초과
  const candidates: PlaceInfo[] = [];
  const fits = new Map<number, TravelFit[]>();
  const maxMinutes = new Map<number, number>();
  for (const place of input.places) {
    if (weatherBlocked(place)) {
      excluded.weather++;
      continue;
    }
    if (vetoedBy(people, place)) {
      excluded.dislike++;
      continue;
    }
    const row = input.travel?.[place.id];
    if (row) {
      const minutes = people.map((p) => row[p.id]);
      if (minutes.every((m): m is number => typeof m === "number")) {
        const f = people.map((p, i) => travelFit(minutes[i] as number, p.tolerance));
        if (f.some((x) => x.excluded)) {
          excluded.travel++;
          continue;
        }
        fits.set(place.id, f);
        maxMinutes.set(place.id, Math.max(...(minutes as number[])));
      }
    }
    candidates.push(place);
  }

  // 이동 항목은 모든 후보에 이동 정보가 있을 때만 쓴다. 일부만 있으면 비교가 공정하지 않아 뺀다.
  const useD = candidates.length > 0 && candidates.every((p) => fits.has(p.id));

  // 2) 항목별 원점수
  const raw = new Map<number, RawParts>();
  for (const place of candidates) {
    const ageRates = people.map((p) => place.cmrcl_age_rate?.[p.age_band] ?? null);
    const A = ageRates.every((r) => r !== null) ? mean(ageRates as number[]) : null;
    const prefs = mean(people.map((p) => personPreference(p, place)));
    const moods = mean(people.map((p) => moodScore(p.mood, place)));
    raw.set(place.id, {
      C: congestionScore(place.congest_lvl),
      A,
      P: clamp01(0.6 * prefs + 0.2 * moods + 0.2 * purposeScore(purpose, place)),
      W: weatherScore(place),
      B: budgetScore(place, budgetBand),
    });
  }
  const normA = minMax(candidates.map((p) => raw.get(p.id)!.A));

  // 3) 가중합. 근거 없는 항목(혼잡도·연령대·예산 정보 없음)은 중립 0.5 로 두고 그렇다고 알린다.
  const used: PartKey[] = (["C", "A", "P", "W", "B"] as PartKey[]).concat(useD ? ["D"] : []);
  const wsum = used.reduce((a, k) => a + weights[k], 0);

  const ranked = candidates.map((place): Scored => {
    const r = raw.get(place.id)!;
    const parts: Partial<Record<PartKey, number>> = {
      C: r.C ?? 0.5,
      A: normA(r.A) ?? 0.5,
      P: r.P,
      W: r.W,
      B: r.B ?? 0.5,
    };
    if (useD) parts.D = travelScore(fits.get(place.id)!);
    const score = used.reduce((a, k) => a + weights[k] * (parts[k] ?? 0), 0) / wsum;
    for (const k of Object.keys(parts) as PartKey[]) parts[k] = round2(parts[k] as number);
    return {
      place_id: place.id,
      name: place.name,
      category: place.category,
      score: round2(score),
      parts,
      reasons: explain(place, r, parts, weights, used, maxMinutes.get(place.id) ?? null, budgetBand, people.length),
      congest_lvl: place.congest_lvl,
      max_minutes: maxMinutes.get(place.id) ?? null,
    };
  });

  ranked.sort((a, b) => b.score - a.score || a.place_id - b.place_id);
  return { ranked, weights, adjustments, used, excluded };
}

/** 이동시간을 구할 후보 장소: 이동을 뺀 점수 상위 k곳. API 호출 수를 줄이려는 1차 선별이다. */
export function shortlist(input: EngineInput, k: number): PlaceInfo[] {
  const { ranked } = scorePlaces({ ...input, travel: undefined });
  const byId = new Map(input.places.map((p) => [p.id, p]));
  return ranked.slice(0, k).map((r) => byId.get(r.place_id)!);
}

// ---------------------------------------------------------------- 추천 근거

function explain(
  place: PlaceInfo,
  raw: RawParts,
  parts: Partial<Record<PartKey, number>>,
  weights: Weights,
  used: PartKey[],
  maxMinutes: number | null,
  budgetBand: number,
  headcount: number,
): string[] {
  const lines: Record<PartKey, string | null> = {
    C: raw.C === null ? null : `지금 혼잡도는 ‘${place.congest_lvl}’이에요.`,
    A: raw.A === null ? null : "참여자 연령대의 소비 비중이 높은 곳이에요.",
    P: "취향과 오늘의 기분에 잘 맞아요.",
    D: maxMinutes === null ? null : headcount > 1 ? `가장 오래 걸리는 사람도 약 ${maxMinutes}분이에요.` : `이동은 약 ${maxMinutes}분이에요.`,
    W: isOutdoor(place) ? "야외 장소인데 날씨가 괜찮아요." : "실내 중심이라 날씨 영향이 적어요.",
    B: raw.B === null ? null : `1인 평균 결제가 예산(${BUDGET_CAP[budgetBand].toLocaleString("ko-KR")}원 이하) 안에 있어요.`,
  };
  // 점수가 높은(0.6 이상) 항목만, 기여가 큰(가중치 × 점수) 순으로 최대 3개
  return used
    .filter((k) => (parts[k] ?? 0) >= 0.6)
    .map((k) => ({ k, gain: weights[k] * (parts[k] ?? 0) }))
    .sort((a, b) => b.gain - a.gain)
    .map(({ k }) => lines[k])
    .filter((l): l is string => l !== null)
    .slice(0, 3);
}
