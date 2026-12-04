import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { CityDataError, parseCityData } from "./parse.ts";

const fixture = readFileSync(new URL("./fixtures/poi009.xml", import.meta.url), "utf8");

test("실제 응답 샘플에서 혼잡도·날씨·결제를 뽑는다", () => {
  const r = parseCityData(fixture);
  assert.equal(r.areaCd, "POI009");
  assert.equal(r.snapshot.congest_lvl, "보통");
  assert.equal(r.snapshot.ppltn_at, "2026-12-04T10:40:00+09:00");
  assert.equal(r.snapshot.congest_fcst?.length, 12);
  assert.equal(r.snapshot.congest_fcst?.[0].time, "2026-12-04T12:00:00+09:00");
  assert.equal(r.snapshot.temp, 5.2);
  assert.equal(r.snapshot.weather_at, "2026-12-04T11:10:00+09:00");
  assert.ok(r.snapshot.fcst24 && r.snapshot.fcst24.length > 0);
  assert.equal(r.snapshot.fcst24[0].dt, "2026-12-04T09:00:00+09:00");
  assert.ok(r.snapshot.pay_cnt !== null);
  assert.ok(r.snapshot.cmrcl_by_category && r.snapshot.cmrcl_by_category.length > 0);
});

test('"-" 는 null 로 바뀐다', () => {
  assert.equal(parseCityData(fixture).snapshot.precipitation, null);
});

test("연령대 비율은 키가 연령대인 객체다", () => {
  const { ppltn_age_rate, cmrcl_age_rate } = parseCityData(fixture).snapshot;
  assert.ok(ppltn_age_rate && "20" in ppltn_age_rate);
  assert.ok(cmrcl_age_rate && "20" in cmrcl_age_rate);
});

test("결제 블록이 없으면 결제 필드만 null", () => {
  const xml = fixture.replace(/<LIVE_CMRCL_STTS>[\s\S]*<\/LIVE_CMRCL_STTS>/, "");
  const r = parseCityData(xml);
  assert.equal(r.snapshot.pay_cnt, null);
  assert.equal(r.snapshot.cmrcl_by_category, null);
  assert.equal(r.snapshot.congest_lvl, "보통");
});

test("오류 코드는 CityDataError 로 던진다", () => {
  const xml =
    "<RESULT><RESULT.CODE>INFO-200</RESULT.CODE><RESULT.MESSAGE>해당하는 데이터가 없습니다.</RESULT.MESSAGE></RESULT>";
  assert.throws(
    () => parseCityData(xml),
    (e: unknown) => e instanceof CityDataError && e.code === "INFO-200",
  );
});

test("빈 응답과 형식 오류를 구분한다", () => {
  assert.throws(() => parseCityData(""), (e: unknown) => e instanceof CityDataError && e.code === "EMPTY");
  assert.throws(() => parseCityData("<a>1</a>"), (e: unknown) => e instanceof CityDataError && e.code === "BAD_FORMAT");
});
