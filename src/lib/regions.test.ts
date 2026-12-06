import assert from "node:assert/strict";
import { test } from "node:test";
import { parseStations, roundPoint } from "./regions.ts";

const body = {
  documents: [
    { place_name: "홍대입구역 2호선", address_name: "서울 마포구 동교동 165", x: "126.923778562273", y: "37.5568707448873" },
    { place_name: "홍대입구역 공항철도", address_name: "서울 마포구 동교동 190-1", x: "126.927010430346", y: "37.5573052656667" },
    { place_name: "해운대역 부산2호선", address_name: "부산 해운대구 우동 656", x: "129.158897240251", y: "35.1636479638612" },
  ],
};

test("역 이름에 노선과 시·구를 붙이고 좌표는 3자리로 줄인다", () => {
  const r = parseStations(body);
  assert.deepEqual(r[0], { label: "홍대입구역 2호선 (서울 마포구)", lat: 37.557, lng: 126.924 });
  assert.equal(r.length, 3);
  assert.equal(r[2].label, "해운대역 부산2호선 (부산 해운대구)");
});

test("같은 이름은 한 번만 남기고 최대 개수를 지킨다", () => {
  const twice = { documents: [...body.documents, body.documents[0]] };
  assert.equal(parseStations(twice).length, 3);
  assert.equal(parseStations(body, 2).length, 2);
});

test("이름이 없거나 좌표가 한반도 밖·오류면 건너뛴다", () => {
  const bad = {
    documents: [
      { place_name: "", address_name: "서울", x: "127", y: "37.5" },
      { place_name: "도쿄역", address_name: "일본", x: "139.77", y: "35.68" },
      { place_name: "좌표없음역", address_name: "서울", x: "abc", y: "37.5" },
    ],
  };
  assert.deepEqual(parseStations(bad), []);
});

test("응답이 비었거나 형식이 달라도 빈 배열", () => {
  assert.deepEqual(parseStations(null), []);
  assert.deepEqual(parseStations({ documents: "x" }), []);
});

test("좌표 반올림과 범위 확인", () => {
  assert.deepEqual(roundPoint(37.54172, 127.04335), { lat: 37.542, lng: 127.043 });
  assert.equal(roundPoint(35.68, 139.69), null);
});
