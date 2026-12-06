// 행정동 목록(src/lib/data/dongs.json) 생성 스크립트. 출발 지역 선택(시·도 → 시·군·구 → 행정동)에 쓴다.
//
// 데이터 출처: https://github.com/vuski/admdongkor — 통계청(SGIS) 행정동 경계를 바탕으로 한 파일.
//   데이터 라이선스 CC BY 4.0, 원출처 공공누리 제1유형(출처표시). 원저장소 LICENSE-DATA §3 의 출처 표시를 README 와
//   동네 선택 화면(src/lib/dongs.ts 의 DONG_ATTRIBUTION)에 함께 둔다. 이 스크립트는 동마다 대표점만 뽑는 가공이다.
//   받는 파일: ver20261001/HangJeongDong_ver20261001.geojson (약 34.6MB)
//   https://raw.githubusercontent.com/vuski/admdongkor/master/ver20261001/HangJeongDong_ver20261001.geojson
//
// 사용법(PowerShell, 받은 파일은 저장소 밖 폴더에 둔다):
//   node scripts/build-dongs.mjs <받은 geojson 경로>
//
// 경계 전체가 아니라 동마다 '경계 안쪽의 대표점'(소수점 3자리, 약 100m)만 남긴다. 이동시간 계산은 동네 단위라 충분하다.

import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const EXPECTED_SHA256 = "843ece3a0b3429742cd4a1b699cc13987a88b5e5401f382e7fdaaa194ea5e605";

const input = process.argv[2];
if (!input) {
  console.error("사용법: node scripts/build-dongs.mjs <HangJeongDong_ver20261001.geojson 경로>");
  process.exit(1);
}

const raw = readFileSync(input);
const sha = createHash("sha256").update(raw).digest("hex");
if (sha !== EXPECTED_SHA256) {
  console.error(`파일 해시가 달라요. 기대 ${EXPECTED_SHA256}\n실제 ${sha}\n다른 버전이면 EXPECTED_SHA256 을 확인한 뒤 바꾸세요.`);
  process.exit(1);
}
const geo = JSON.parse(raw.toString("utf8"));

/** 링의 부호 있는 넓이와 무게중심 */
function ringCentroid(ring) {
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0, n = ring.length - 1; i < n; i++) {
    const [x0, y0] = ring[i];
    const [x1, y1] = ring[i + 1];
    const f = x0 * y1 - x1 * y0;
    a += f;
    cx += (x0 + x1) * f;
    cy += (y0 + y1) * f;
  }
  a /= 2;
  if (a === 0) return { area: 0, x: ring[0][0], y: ring[0][1] };
  return { area: Math.abs(a), x: cx / (6 * a), y: cy / (6 * a) };
}

function inside(ring, x, y) {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

/** 경계 안쪽의 대표점: 가장 큰 폴리곤의 무게중심, 밖이면 그 높이에서 가장 넓은 가로 구간의 가운데 */
function representative(geometry) {
  const polys = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
  let best = null;
  for (const poly of polys) {
    const c = ringCentroid(poly[0]);
    if (!best || c.area > best.area) best = { ...c, ring: poly[0] };
  }
  if (inside(best.ring, best.x, best.y)) return [best.y, best.x];

  const xs = [];
  const { ring, y } = best;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y) xs.push(((xj - xi) * (y - yi)) / (yj - yi) + xi);
  }
  xs.sort((p, q) => p - q);
  let widest = [xs[0], xs[1]];
  for (let k = 0; k + 1 < xs.length; k += 2) if (xs[k + 1] - xs[k] > widest[1] - widest[0]) widest = [xs[k], xs[k + 1]];
  return [y, (widest[0] + widest[1]) / 2];
}

const round3 = (v) => Math.round(v * 1000) / 1000;

// { 시·도: { 시·군·구: [[동, 위도, 경도], ...] } }
const tree = {};
let count = 0;
for (const f of geo.features) {
  // adm_nm 은 "시·도 [시] [구·군] 동" 이 공백으로 이어진 이름이다(예: 경기도 수원시 장안구 영화동).
  // sggnm 은 공백이 빠져 있어 쓰지 않고 이름을 직접 나눈다.
  const { adm_nm: full, sidonm } = f.properties;
  const tokens = full.split(" ");
  const dong = tokens[tokens.length - 1];
  // 원본은 "수원시장안구"처럼 시와 구가 붙어 있어 "수원시 장안구"로 띄운다.
  const sgg = (tokens.slice(1, -1).join(" ") || sidonm).replace(/^(.+시)(.+[구군])$/, "$1 $2");
  if (tokens.length < 2 || tokens[0] !== sidonm || !dong) throw new Error(`이름을 해석하지 못했어요: ${full}`);
  const [lat, lng] = representative(f.geometry);
  if (!(lat > 33 && lat < 39 && lng > 124 && lng < 132)) throw new Error(`좌표가 한반도 밖이에요: ${full} ${lat},${lng}`);
  ((tree[sidonm] ??= {})[sgg] ??= []).push([dong, round3(lat), round3(lng)]);
  count++;
}

for (const sgg of Object.values(tree)) for (const dongs of Object.values(sgg)) dongs.sort((a, b) => a[0].localeCompare(b[0], "ko"));

const out = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "lib", "data", "dongs.json");
writeFileSync(out, JSON.stringify(tree));
console.log(`행정동 ${count}곳, 시·도 ${Object.keys(tree).length}곳 → ${out}`);
