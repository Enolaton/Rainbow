import assert from "node:assert/strict";
import { test } from "node:test";
import { hourWindow, nowHourKst, parseHours, windowLabel } from "./time-window.ts";

test("hourWindow: 둘 다 → 시작~종료(끝 미포함)", () => {
  const w = hourWindow(14, 18);
  assert.deepEqual(w.hours, [14, 15, 16, 17]);
  assert.equal(w.basis, "range");
});

test("hourWindow: 시작만 → 3시간, 자정을 넘기면 하루 안에서 자른다", () => {
  assert.deepEqual(hourWindow(14, null).hours, [14, 15, 16]);
  assert.equal(hourWindow(14, null).basis, "start");
  assert.deepEqual(hourWindow(22, null).hours, [22, 23]);
});

test("hourWindow: 끝만 → 끝 직전 3시간", () => {
  assert.deepEqual(hourWindow(null, 20).hours, [17, 18, 19]);
  assert.equal(hourWindow(null, 20).basis, "end");
  assert.deepEqual(hourWindow(null, 2).hours, [0, 1]);
});

test("hourWindow: 둘 다 미정 → 10~20시", () => {
  const w = hourWindow(null, null);
  assert.deepEqual(w.hours, [10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
  assert.equal(w.basis, "default");
});

test("hourWindow: 종료 24(자정)도 받는다", () => {
  assert.deepEqual(hourWindow(21, 24).hours, [21, 22, 23]);
});

test("windowLabel", () => {
  assert.equal(windowLabel(14, 18), "14시~18시");
  assert.equal(windowLabel(14, null), "14시부터");
  assert.equal(windowLabel(null, 20), "20시까지");
  assert.equal(windowLabel(null, null), "시각 미정");
});

test("parseHours: 미정·정상", () => {
  assert.deepEqual(parseHours("", "", false, 0), { ok: true, start: null, end: null });
  assert.deepEqual(parseHours("14", "18", false, 0), { ok: true, start: 14, end: 18 });
  assert.deepEqual(parseHours("", "24", false, 0), { ok: true, start: null, end: 24 });
});

test("parseHours: 범위·순서 오류", () => {
  const r1 = parseHours("24", "", false, 0);
  assert.ok(!r1.ok && r1.errors.start_hour);
  const r2 = parseHours("", "0", false, 0);
  assert.ok(!r2.ok && r2.errors.end_hour);
  const r3 = parseHours("18", "18", false, 0);
  assert.ok(!r3.ok && r3.errors.end_hour);
  const r4 = parseHours("abc", "", false, 0);
  assert.ok(!r4.ok && r4.errors.start_hour);
});

test("parseHours: 오늘은 지금 '시' 이후만 (13시 10분이면 14시부터)", () => {
  assert.ok(!parseHours("13", "", true, 13).ok);
  assert.ok(parseHours("14", "", true, 13).ok);
  assert.ok(!parseHours("", "13", true, 13).ok);
  assert.ok(parseHours("", "14", true, 13).ok);
  // 오늘이 아니면 상관없다
  assert.ok(parseHours("9", "", false, 13).ok);
});

test("nowHourKst: UTC 04:10 = 한국 13시", () => {
  assert.equal(nowHourKst(new Date("2026-12-09T04:10:00Z")), 13);
  assert.equal(nowHourKst(new Date("2026-12-09T15:00:00Z")), 0);
});
