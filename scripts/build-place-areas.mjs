// 「서울시 주요 121장소 영역.zip」(shapefile, WGS84)에서 장소별 영역(폴리곤)을 읽어
// places.area / lat / lng 를 채우는 마이그레이션 SQL 을 출력한다. 추가 패키지 없음(Node.js 18 이상).
//
// 재현 방법:
//   1. 서울 열린데이터광장 citydata 페이지(https://data.seoul.go.kr/dataList/OA-21285/F/1/datasetView.do)의
//      첨부 파일 「서울시 주요 121장소 영역.zip」(2026-04-02 수정본, 134,502바이트)을 받아 새 폴더에 푼다.
//      (페이지의 다운로드 버튼은 POST https://datafile.seoul.go.kr/bigfile/iot/inf/nio_download.do 에
//       infId=OA-21285, seq=24, infSeq=2 를 보낸다.)
//   2. node scripts/build-place-areas.mjs "<푼 폴더>/서울시 주요 121장소 영역" > supabase/migrations/<번호>_place_areas.sql
//
// 원본이 다르면(파일이 갱신됐거나 손상됐으면) 아래 SHA-256 이 맞지 않아 중단한다.
// 자치구(district)는 이 파일에 없어 채우지 않는다.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const EXPECTED_SHA256 = {
  shp: "9eef0bf49077a286450fdba2af93e314da5c29e5a77109c322aa2049e732da5a",
  dbf: "863886915e5e154dba303f241283b5cb2b0e112ee284aea6e83cfc180ba6f62a",
};
const EXPECTED_PLACES = 121;

const base = process.argv[2];
if (!base) {
  console.error('사용법: node scripts/build-place-areas.mjs "<shapefile 경로(확장자 제외)>"');
  process.exit(1);
}

function load(ext) {
  const buf = readFileSync(`${base}.${ext}`);
  const sha = createHash("sha256").update(buf).digest("hex");
  if (sha !== EXPECTED_SHA256[ext]) {
    throw new Error(`.${ext} 해시가 다릅니다(원본이 바뀌었거나 손상). 기대 ${EXPECTED_SHA256[ext]}, 실제 ${sha}`);
  }
  return buf;
}

// dbf: AREA_CD 를 읽는다. 인코딩은 .cpg 에 적힌 UTF-8.
function readCodes(b) {
  const count = b.readUInt32LE(4);
  const headerLen = b.readUInt16LE(8);
  const recLen = b.readUInt16LE(10);
  const fields = [];
  for (let o = 32; b[o] !== 0x0d; o += 32) {
    fields.push({ name: b.toString("latin1", o, o + 11).replace(/\0+$/, ""), len: b[o + 16] });
  }
  const dec = new TextDecoder("utf-8");
  const codes = [];
  for (let i = 0; i < count; i++) {
    let p = headerLen + i * recLen + 1; // 첫 바이트는 삭제 표시
    for (const f of fields) {
      if (f.name === "AREA_CD") codes.push(dec.decode(b.subarray(p, p + f.len)).trim());
      p += f.len;
    }
  }
  return codes;
}

// shp 폴리곤(유형 5) → WKT MULTIPOLYGON. 바깥 고리는 시계 방향, 구멍은 반시계 방향이다.
// 방향 보정과 유효성 검사는 DB(ST_MakeValid, ST_ForcePolygonCCW)가 한다.
function ringArea(ring) {
  let a = 0;
  for (let i = 0; i < ring.length - 1; i++) a += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
  return a / 2;
}

function readShpWkt(b) {
  const out = [];
  let o = 100;
  while (o < b.length) {
    const contentLen = b.readUInt32BE(o + 4) * 2;
    const start = o + 8;
    const type = b.readInt32LE(start);
    if (type !== 5) throw new Error(`지원하지 않는 도형 유형 ${type} (레코드 ${out.length + 1})`);
    const numParts = b.readInt32LE(start + 36);
    const numPoints = b.readInt32LE(start + 40);
    const partsAt = start + 44;
    const pointsAt = partsAt + numParts * 4;
    const parts = [];
    for (let i = 0; i < numParts; i++) parts.push(b.readInt32LE(partsAt + i * 4));
    parts.push(numPoints);

    const polygons = []; // 각 원소: [바깥 고리, 구멍...]
    for (let r = 0; r < numParts; r++) {
      const ring = [];
      for (let i = parts[r]; i < parts[r + 1]; i++) {
        ring.push([b.readDoubleLE(pointsAt + i * 16), b.readDoubleLE(pointsAt + i * 16 + 8)]);
      }
      const first = ring[0];
      const last = ring[ring.length - 1];
      if (first[0] !== last[0] || first[1] !== last[1]) throw new Error(`닫히지 않은 고리 (레코드 ${out.length + 1})`);
      // 시계 방향(면적 < 0) = 바깥 고리, 반시계 방향 = 구멍
      if (ringArea(ring) < 0 || polygons.length === 0) polygons.push([ring]);
      else polygons[polygons.length - 1].push(ring);
    }
    const fmt = (ring) => "(" + ring.map(([x, y]) => `${x.toFixed(6)} ${y.toFixed(6)}`).join(",") + ")";
    out.push("MULTIPOLYGON(" + polygons.map((rings) => "(" + rings.map(fmt).join(",") + ")").join(",") + ")");
    o = start + contentLen;
  }
  return out;
}

const codes = readCodes(load("dbf"));
const wkts = readShpWkt(load("shp"));
if (codes.length !== EXPECTED_PLACES || wkts.length !== EXPECTED_PLACES) {
  throw new Error(`장소 수가 ${EXPECTED_PLACES}이 아닙니다: dbf ${codes.length}, shp ${wkts.length}`);
}
if (new Set(codes).size !== codes.length) throw new Error("AREA_CD 가 중복됩니다.");

const sql = [];
sql.push("-- 장소 영역(폴리곤)과 대표점 좌표를 채운다.");
sql.push("--");
sql.push("-- 출처: 서울 열린데이터광장 「서울시 실시간 도시데이터」(OA-21285) 첨부 파일 「서울시 주요 121장소 영역.zip」(2026-04-02),");
sql.push("--       shapefile(WGS84). 생성 스크립트: scripts/build-place-areas.mjs (재현 방법과 원본 해시는 스크립트 머리말)");
sql.push("-- - area: 장소 영역. 행사 좌표 매칭(ST_Covers)과 영역까지의 거리(ST_Distance)에 쓴다.");
sql.push("-- - lat, lng: 영역 안이 보장되는 대표점(ST_PointOnSurface). 지도 핀·화면 표시용이다.");
sql.push("-- - 자치구(district)는 영역 파일에 없어 채우지 않는다.");
sql.push("-- - PostGIS 는 extensions 스키마에 둔다. search_path 를 비운 함수에서는 extensions.ST_... 로 스키마를 붙여 호출한다.");
sql.push("-- - 끝의 검사가 하나라도 맞지 않으면 예외가 나 전체가 롤백된다.");
sql.push("");
sql.push("create extension if not exists postgis with schema extensions;");
sql.push("");
sql.push("alter table public.places add column area extensions.geography(MultiPolygon, 4326);");
sql.push("create index places_area_gix on public.places using gist (area);");
sql.push("");
sql.push("-- 영역: 방향을 바로잡고 유효하지 않은 도형은 고친 뒤 MultiPolygon 으로 맞춘다.");
sql.push("with src(area_cd, wkt) as (values");
sql.push(codes.map((cd, i) => `  ('${cd.replace(/'/g, "''")}', '${wkts[i]}')`).join(",\n"));
sql.push(")");
sql.push("update public.places p");
sql.push("set area = extensions.ST_Multi(");
sql.push("      extensions.ST_ForcePolygonCCW(");
sql.push("        extensions.ST_CollectionExtract(extensions.ST_MakeValid(extensions.ST_GeomFromText(src.wkt, 4326)), 3)")
sql.push("      )")
sql.push("    )::extensions.geography");
sql.push("from src");
sql.push("where p.area_cd = src.area_cd and p.area is null;");
sql.push("");
sql.push("-- 대표점: 이미 수동으로 고친 값은 덮어쓰지 않는다.");
sql.push("update public.places");
sql.push("set lat = extensions.ST_Y(extensions.ST_PointOnSurface(area::extensions.geometry)),");
sql.push("    lng = extensions.ST_X(extensions.ST_PointOnSurface(area::extensions.geometry))");
sql.push("where area is not null and lat is null and lng is null;");
sql.push("");
sql.push("do $$");
sql.push("declare");
sql.push("  v_total   integer;");
sql.push("  v_missing integer;");
sql.push("  v_invalid integer;");
sql.push("  v_outside integer;");
sql.push("  v_range   integer;");
sql.push("begin");
sql.push("  select count(*) into v_total from public.places;");
sql.push(`  if v_total <> ${EXPECTED_PLACES} then`);
sql.push(`    raise exception 'places 가 ${EXPECTED_PLACES}행이 아닙니다: %', v_total;`);
sql.push("  end if;");
sql.push("  select count(*) into v_missing from public.places where area is null or lat is null or lng is null;");
sql.push("  if v_missing > 0 then raise exception '영역·좌표가 비어 있는 장소가 % 곳 남았습니다.', v_missing; end if;");
sql.push("  select count(*) into v_invalid from public.places where not extensions.ST_IsValid(area::extensions.geometry);");
sql.push("  if v_invalid > 0 then raise exception '유효하지 않은 영역이 % 개 있습니다.', v_invalid; end if;");
sql.push("  select count(*) into v_range from public.places");
sql.push("    where lat not between 37.4 and 37.75 or lng not between 126.7 and 127.25;");
sql.push("  if v_range > 0 then raise exception '서울 범위를 벗어난 좌표가 % 개 있습니다.', v_range; end if;");
sql.push("  -- 대표점은 자기 영역 안(소수점 반올림 오차 1m 허용)에 있어야 한다.");
sql.push("  select count(*) into v_outside from public.places");
sql.push("    where not extensions.ST_DWithin(area, extensions.ST_SetSRID(extensions.ST_MakePoint(lng, lat), 4326)::extensions.geography, 1);");
sql.push("  if v_outside > 0 then raise exception '대표점이 영역 밖에 있는 장소가 % 곳입니다.', v_outside; end if;");
sql.push("end $$;");
console.log(sql.join("\n"));
