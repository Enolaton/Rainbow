#!/usr/bin/env node
// 서울시 실시간 도시데이터(citydata) 호출 검증 스크립트
//
// 확인 항목: 응답 코드, 응답 시간, 혼잡도·날씨·결제(상권)·문화행사 필드가 실제로 채워지는지.
// 원본 XML은 data/raw/citydata/ 에 저장하고(커밋 제외), 요약은 표로 출력하고 data/citydata-check.md 에 남긴다.
//
// 사용법
//   node scripts/check-citydata.mjs                     # .env 의 SEOUL_API_KEY 사용, 기본 장소
//   node scripts/check-citydata.mjs 강남역 "홍대 관광특구"  # 장소 지정 (장소명 또는 POI 코드)
//   node scripts/check-citydata.mjs --sample            # 샘플키(sample)로 호출 (키 발급 전 동작 확인용)

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RAW_DIR = path.join(ROOT, 'data', 'raw', 'citydata');
const SUMMARY_FILE = path.join(ROOT, 'data', 'citydata-check.md');
const BASE_URL = 'http://openapi.seoul.go.kr:8088';
const DEFAULT_PLACES = ['강남역', '홍대 관광특구', '성수카페거리', '여의도한강공원'];
const TIMEOUT_MS = 20_000;

// ---------- 설정 읽기 ----------

async function loadDotEnv() {
  const file = path.join(ROOT, '.env');
  if (!existsSync(file)) return;
  const text = await readFile(file, 'utf8');
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) {
      process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
    }
  }
}

function parseArgs(argv) {
  const useSample = argv.includes('--sample');
  const places = argv.filter((a) => !a.startsWith('--'));
  return { useSample, places: places.length ? places : DEFAULT_PLACES };
}

// ---------- 최소 XML 추출 (의존성 없이) ----------

const firstTag = (xml, tag) => {
  const m = xml.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`));
  return m ? m[1].trim() : null;
};
const allTags = (xml, tag) =>
  [...xml.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'g'))].map((m) => m[1].trim());
const countTag = (xml, tag) => (xml.match(new RegExp(`<${tag}>`, 'g')) || []).length;
const filled = (v) => v !== null && v !== '' && v !== '-';

function summarize(area, xml, ms, status) {
  // 결과 코드는 RESULT.CODE 또는 RESULT 블록 안의 CODE 로 온다.
  const resultBlock = firstTag(xml, 'RESULT') ?? '';
  const code = firstTag(xml, 'RESULT.CODE') ?? firstTag(resultBlock, 'CODE');
  const message = firstTag(xml, 'RESULT.MESSAGE') ?? firstTag(resultBlock, 'MESSAGE');

  const cmrcl = firstTag(xml, 'LIVE_CMRCL_STTS') ?? '';
  return {
    area,
    httpStatus: status,
    ms,
    code,
    message,
    areaNm: firstTag(xml, 'AREA_NM'),
    areaCd: firstTag(xml, 'AREA_CD'),
    // 혼잡도
    congestLvl: firstTag(xml, 'AREA_CONGEST_LVL'),
    ppltnRate20: firstTag(xml, 'PPLTN_RATE_20'),
    fcstCount: countTag(xml, 'FCST_TIME'),
    // 날씨
    temp: firstTag(firstTag(xml, 'WEATHER_STTS') ?? '', 'TEMP'),
    pcpMsg: firstTag(xml, 'PCP_MSG'),
    pm10: firstTag(xml, 'PM10'),
    weatherAlerts: countTag(xml, 'WARN_VAL'),
    // 결제(상권)
    cmrclLvl: firstTag(cmrcl, 'AREA_CMRCL_LVL'),
    paymentCnt: firstTag(cmrcl, 'AREA_SH_PAYMENT_CNT'),
    cmrcl20Rate: firstTag(cmrcl, 'CMRCL_20_RATE'),
    categoryCount: allTags(cmrcl, 'RSB_MID_CTGR').length,
    cmrclTime: firstTag(cmrcl, 'CMRCL_TIME'),
    // 문화행사
    eventCount: countTag(xml, 'EVENT_NM'),
  };
}

// ---------- 호출 ----------

async function fetchArea(key, area) {
  const url = `${BASE_URL}/${encodeURIComponent(key)}/xml/citydata/1/5/${encodeURIComponent(area)}`;
  const started = performance.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    const xml = await res.text();
    return { xml, status: res.status, ms: Math.round(performance.now() - started) };
  } catch (err) {
    return { xml: '', status: `ERR ${err.name}`, ms: Math.round(performance.now() - started) };
  } finally {
    clearTimeout(timer);
  }
}

// ---------- 출력 ----------

const yn = (v) => (filled(v) ? v : '없음');

function toMarkdown(rows, { useSample, startedAt }) {
  const lines = [
    `# citydata 검증 결과`,
    ``,
    `- 실행 시각: ${startedAt}`,
    `- 인증키: ${useSample ? '샘플키(sample)' : '.env 의 SEOUL_API_KEY'}`,
    ``,
    ...(useSample ? ['> 샘플키는 요청한 장소와 상관없이 항상 같은 예시 장소를 돌려줍니다. "응답 장소" 열을 확인하세요.', ''] : []),
    `| 요청 장소 | 응답 장소 | 코드 | 결과 | 응답(ms) | 혼잡도 | 20대 인구(%) | 예측 건수 | 기온 | PM10 | 상권 | 결제 건수 | 20대 소비(%) | 업종 수 | 행사 수 |`,
    `| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |`,
  ];
  for (const r of rows) {
    lines.push(
      `| ${r.area} | ${yn(r.areaNm)} | ${yn(r.areaCd)} | ${r.code ?? r.httpStatus} | ${r.ms} | ${yn(r.congestLvl)} | ${yn(r.ppltnRate20)} | ${r.fcstCount} | ${yn(r.temp)} | ${yn(r.pm10)} | ${yn(r.cmrclLvl)} | ${yn(r.paymentCnt)} | ${yn(r.cmrcl20Rate)} | ${r.categoryCount} | ${r.eventCount} |`,
    );
  }
  const noPay = rows.filter((r) => r.code === 'INFO-000' && !filled(r.cmrcl20Rate)).map((r) => r.area);
  const failed = rows.filter((r) => r.code !== 'INFO-000');
  lines.push('', '## 판정', '');
  lines.push(failed.length ? `- 실패: ${failed.map((r) => `${r.area}(${r.code ?? r.httpStatus}: ${r.message ?? ''})`).join(', ')}` : '- 모든 장소 호출 성공');
  lines.push(noPay.length ? `- 결제(20대 소비 비율) 없음: ${noPay.join(', ')}` : '- 성공한 모든 장소에 결제 데이터 있음');
  const avg = Math.round(rows.reduce((s, r) => s + r.ms, 0) / rows.length);
  lines.push(`- 평균 응답 시간: ${avg} ms (121곳 순차 호출 시 약 ${Math.round((avg * 121) / 1000)}초)`);
  return lines.join('\n') + '\n';
}

// ---------- 실행 ----------

async function main() {
  await loadDotEnv();
  const { useSample, places } = parseArgs(process.argv.slice(2));
  const key = useSample ? 'sample' : process.env.SEOUL_API_KEY;
  if (!key) {
    console.error('SEOUL_API_KEY 가 없습니다. .env.example 을 복사해 .env 를 만들고 키를 넣거나, --sample 로 실행하세요.');
    process.exit(1);
  }

  await mkdir(RAW_DIR, { recursive: true });
  const startedAt = new Date().toISOString();
  const stamp = startedAt.replace(/[:.]/g, '-');
  const rows = [];

  for (const area of places) {
    process.stdout.write(`호출 중: ${area} ... `);
    const { xml, status, ms } = await fetchArea(key, area);
    const safeName = area.replace(/[\\/:*?"<>|\s·]/g, '_');
    await writeFile(path.join(RAW_DIR, `${stamp}_${safeName}.xml`), xml, 'utf8');
    const row = summarize(area, xml, ms, status);
    rows.push(row);
    console.log(`${row.code ?? status} (${ms} ms)`);
  }

  const md = toMarkdown(rows, { useSample, startedAt });
  await writeFile(SUMMARY_FILE, md, 'utf8');
  console.log('\n' + md);
  console.log(`원본 XML: ${path.relative(ROOT, RAW_DIR)}`);
  console.log(`요약: ${path.relative(ROOT, SUMMARY_FILE)}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
