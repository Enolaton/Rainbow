import assert from "node:assert/strict";
import { test } from "node:test";
import {
  GROUP_PURPOSES,
  invitePath,
  maxMembersFor,
  normalizeInviteCode,
  parseGroupForm,
  parsePreferenceChoice,
  preferenceArgs,
  purposeLabel,
} from "./groups.ts";

function form(entries: Record<string, string>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(entries)) f.set(k, v);
  return f;
}

test("목적은 가족·친구·데이트·혼자 네 가지다", () => {
  assert.deepEqual(
    GROUP_PURPOSES.map((p) => p.value),
    ["family", "friends", "date", "solo"],
  );
  assert.equal(purposeLabel("date"), "데이트");
  assert.equal(purposeLabel("unknown"), "unknown");
});

test("혼자는 정원 1명, 나머지는 8명", () => {
  assert.equal(maxMembersFor("solo"), 1);
  for (const p of ["family", "friends", "date"] as const) assert.equal(maxMembersFor(p), 8, p);
});

test("정상 입력: 이름 공백을 정리하고 정원을 정한다", () => {
  const r = parseGroupForm(form({ name: "  주말   나들이 ", type: "friends" }));
  assert.ok(r.ok);
  assert.deepEqual(r.value, { name: "주말 나들이", type: "friends", max_members: 8 });
  const solo = parseGroupForm(form({ name: "나", type: "solo" }));
  assert.ok(solo.ok);
  assert.equal(solo.value.max_members, 1);
});

test("이름이 비었거나 30자를 넘으면 거부", () => {
  for (const name of ["", "   "]) {
    const r = parseGroupForm(form({ name, type: "family" }));
    assert.ok(!r.ok && r.errors.name, JSON.stringify(name));
  }
  const long = parseGroupForm(form({ name: "가".repeat(31), type: "family" }));
  assert.ok(!long.ok && long.errors.name);
  assert.ok(parseGroupForm(form({ name: "가".repeat(30), type: "family" })).ok);
});

test("허용되지 않은 목적(소개팅, 직장 모임, couple, 임의 문자열)은 거부", () => {
  for (const type of ["", "blind_date", "work", "couple", "custom:evil"]) {
    const r = parseGroupForm(form({ name: "모임", type }));
    assert.ok(!r.ok && r.errors.type, type);
  }
  assert.ok(!parseGroupForm(form({ name: "모임" })).ok);
});

test("초대 링크 경로", () => {
  assert.equal(invitePath("ABC123"), "/join/ABC123");
  assert.equal(invitePath("a/b"), "/join/a%2Fb");
});

function prefs(mode: string, likes: string[], dislikes: string[]): FormData {
  const f = new FormData();
  f.set("pref_mode", mode);
  for (const l of likes) f.append("likes", l);
  for (const d of dislikes) f.append("dislikes", d);
  return f;
}

test("취향 선택: 기본은 저장된 성향", () => {
  const r = parsePreferenceChoice(new FormData());
  assert.ok(r.ok);
  assert.deepEqual(r.value, { mode: "saved" });
  assert.deepEqual(preferenceArgs(r.value), { p_likes: null, p_dislikes: null });
  // 저장된 성향을 고르면 같이 넘어온 체크값은 무시한다.
  const ignored = parsePreferenceChoice(prefs("saved", ["카페"], []));
  assert.ok(ignored.ok && ignored.value.mode === "saved");
});

test("취향 선택: 새로 체크하면 목록에 있는 태그만 중복 없이 받는다", () => {
  const r = parsePreferenceChoice(prefs("new", ["카페", "카페", "해킹", "야경"], ["쇼핑"]));
  assert.ok(r.ok);
  assert.deepEqual(r.value, { mode: "new", likes: ["카페", "야경"], dislikes: ["쇼핑"] });
  assert.deepEqual(preferenceArgs(r.value), { p_likes: ["카페", "야경"], p_dislikes: ["쇼핑"] });
});

test("취향 선택: 좋아하는 것과 피할 것이 겹치면 거부", () => {
  assert.ok(!parsePreferenceChoice(prefs("new", ["카페"], ["카페"])).ok);
});

test("초대 코드 정리", () => {
  assert.equal(normalizeInviteCode(" ab12 cd "), "AB12CD");
  for (const bad of ["", "   ", "a/b", "가나다", "A".repeat(33)]) assert.equal(normalizeInviteCode(bad), null, bad);
});
