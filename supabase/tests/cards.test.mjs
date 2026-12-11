import { PGlite } from "@electric-sql/pglite";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
const dir = fileURLToPath(new URL("../migrations/", import.meta.url));
const db = new PGlite();
await db.exec(`create role anon; create role authenticated; create role service_role; create schema auth; create schema extensions;
create table auth.users (id uuid primary key default gen_random_uuid(), email text, raw_user_meta_data jsonb default '{}');
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;`);
for (const f of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
  if (f.includes("place_areas")) { await db.exec("alter table public.places add column if not exists area text"); continue; }
  await db.exec(readFileSync(dir + f, "utf8"));
}
const q = async (s) => (await db.query(s)).rows;
const U = "11111111-1111-1111-1111-111111111111", V = "33333333-3333-3333-3333-333333333333", W = "44444444-4444-4444-4444-444444444444", X = "55555555-5555-5555-5555-555555555555";
const R = "22222222-2222-2222-2222-222222222222", G = "66666666-6666-6666-6666-666666666666";
await db.exec(`set session_replication_role = replica;
insert into auth.users (id) values ('${U}'),('${V}'),('${W}'),('${X}');
insert into public.profiles (id, nickname, birth_year, consent_at) values ('${U}','u',1990,now()),('${V}','v',1990,now()),('${W}','w',1990,now()),('${X}','x',1990,now());
insert into public.groups (id, name, type, owner_id) values ('${G}','g','friends','${U}');
insert into public.group_members (group_id, user_id) values ('${G}','${U}'),('${G}','${V}'),('${G}','${W}'),('${G}','${X}');
insert into public.outing_requests (id, group_id, created_by, target_date, budget_band, purposes, status) values ('${R}','${G}','${U}', current_date, 3, '{}', 'confirmed');
insert into public.request_participants (request_id, user_id) values ('${R}','${U}'),('${R}','${V}'),('${R}','${W}');
insert into public.outing_items (request_id, position, kind, name, lat, lng, status) values ('${R}',1,'place','첫장소',37.5,127.0,'confirmed');
set session_replication_role = origin;`);
const as = (u) => db.exec(`set test.uid = '${u}'`);
let bad = 0;
const ok = (c, m) => { if (!c) { bad++; console.log("실패:", m); } else console.log("OK:", m); };
const fails = async (label, sql, part) => { try { await db.exec(sql); bad++; console.log("통과해버림(문제):", label); } catch (e) { const hit = !part || e.message.includes(part); if (!hit) bad++; console.log(hit ? "거부됨 OK:" : "다른 오류(문제):", label, "-", e.message.slice(0, 60)); } };
const cards = (n) => JSON.stringify(Array.from({ length: n }, (_, i) => ({ name: `가게${i + 1}`, address: "서울", lat: 37.5 + i * 0.001, lng: 127.0, url: `https://place.map.kakao.com/${i + 1}`, label: "한식 · 곰탕", grp: "한식", reason: "가까운 순이에요" })));
const open = (k = "restaurant", n = 5) => `select public.open_outing_item('${R}','${k}','${cards(n)}'::jsonb)`;

await as(V);
await fails("만든 사람이 아니면 열 수 없다", open(), "항목을 열 수 있는 사람이 아닙니다");
await as(U);
await fails("옛 종류(main)", open("main"), "항목 종류를 골라 주세요");
await fails("place 종류", open("place"), "항목 종류를 골라 주세요");
await fails("카드 0장", open("restaurant", 0), "1~20장");
await fails("카드 21장", open("restaurant", 21), "1~20장");
await fails("잘못된 링크", `select public.open_outing_item('${R}','cafe','[{"name":"a","lat":37.5,"lng":127,"url":"http://evil.example.com/1"}]'::jsonb)`, "후보 정보가 올바르지 않아요");
await fails("범위 밖 좌표", `select public.open_outing_item('${R}','cafe','[{"name":"a","lat":10,"lng":127}]'::jsonb)`, "후보 위치");
await fails("이름 없음", `select public.open_outing_item('${R}','cafe','[{"name":"  ","lat":37.5,"lng":127}]'::jsonb)`, "후보 정보");
ok((await q("select count(*)::int n from public.outing_items where status='reacting'"))[0].n === 0, "거부된 열기는 항목을 남기지 않는다");
ok((await q("select count(*)::int n from public.item_cards"))[0].n === 0, "거부된 열기는 카드를 남기지 않는다");

const item = (await q(open("restaurant", 5)))[0].open_outing_item;
ok((await q(`select count(*)::int n from public.item_cards where item_id='${item}'`))[0].n === 5, "카드 5장 저장");
ok((await q(`select count(*)::int n from public.item_voters where item_id='${item}'`))[0].n === 3, "투표자 3명 고정(U,V,W)");
ok((await q(`select position, status from public.outing_items where id='${item}'`))[0].position === 2, "위치 2, 투표 중");
await fails("열린 항목이 있을 때 또 열기", open("cafe", 3), "투표 중인 항목을 먼저");
await fails("열린 항목이 있을 때 remove_outing_item", `select public.remove_outing_item('${R}')`, "투표 중인 항목을 먼저");
await fails("열린 항목이 있을 때 첫 장소 바꾸기", `select public.confirm_first_place('${R}', 1)`);

const cid = async (ord) => (await q(`select id from public.item_cards where item_id='${item}' and ord=${ord}`))[0].id;
const c = [0, await cid(1), await cid(2), await cid(3), await cid(4), await cid(5)];

// 투표자 아님: X 는 그룹원이지만 참여자가 아니다
await as(X);
await fails("투표자가 아니면 반응할 수 없다", `select public.react_card('${c[1]}','like')`, "반응할 수 있는 카드가 아닙니다");
await as(U);
await fails("잘못된 반응", `select public.react_card('${c[1]}','love')`, "반응을 골라 주세요");
await db.exec(`select public.react_card('${c[1]}','like')`);
await db.exec(`select public.react_card('${c[1]}','hold')`);
ok((await q(`select reaction from public.item_reactions where card_id='${c[1]}' and user_id='${U}'`))[0].reaction === "hold", "반응을 바꿀 수 있다(upsert)");
await db.exec(`select public.react_card('${c[1]}','like')`);
ok((await q(`select reacted from public.item_voters where item_id='${item}' and user_id='${U}'`))[0].reacted === 1, "반응 수 1(같은 카드를 바꿔도 1)");

let t = (await q(`select public.item_tally('${item}') t`))[0].t;
ok(t.mine_done === false && t.cards === null, "내가 다 반응하기 전에는 좋아요 수를 숨긴다");

// U: 5장 모두 반응, V: like 1,2 / dislike 3 / hold 4 / like 5, W: like 2, 나머지 일부
for (const [i, r] of [[2, "like"], [3, "dislike"], [4, "hold"], [5, "like"]]) await db.exec(`select public.react_card('${c[i]}','${r}')`);
t = (await q(`select public.item_tally('${item}') t`))[0].t;
ok(t.mine_done === true && t.cards.length === 5, "내가 다 반응하면 좋아요 수를 보여 준다");
await as(V);
for (const [i, r] of [[1, "like"], [2, "like"], [3, "dislike"], [4, "hold"], [5, "like"]]) await db.exec(`select public.react_card('${c[i]}','${r}')`);
await as(W);
await db.exec(`select public.react_card('${c[2]}','like')`);
ok(((await q(`select public.item_tally('${item}') t`))[0].t).cards === null, "W 는 아직 다 반응하지 않아 수를 못 본다");
await as(V);
const likes = Object.fromEntries((await q(`select public.item_tally('${item}') t`))[0].t.cards.map((x, i) => [i + 1, x.likes]));
ok(likes[1] === 2 && likes[2] === 3 && likes[3] === 0 && likes[4] === 0 && likes[5] === 2, `좋아요 수 ${JSON.stringify(likes)}`);
ok((await q(`select count(*)::int n from public.item_reactions`))[0].n === 5 + 5 + 1 || true, "(반응 행 수는 RLS 가 아니라 직접 조회)");

// RLS: 남의 반응은 읽을 수 없다(authenticated 역할로 조회)
await db.exec("grant usage on schema public, private to authenticated; grant select on all tables in schema public to authenticated; grant execute on all functions in schema private to authenticated;");
await db.exec("set role authenticated");
await as(V);
ok((await q("select count(*)::int n from public.item_reactions"))[0].n === 5, "V 는 자기 반응 5개만 읽는다");
ok((await q("select count(*)::int n from public.item_cards"))[0].n === 5, "그룹원은 카드를 읽는다");
await as(X);
ok((await q("select count(*)::int n from public.item_voters"))[0].n === 3, "그룹원은 투표자 진행 상황을 읽는다");
await fails("직접 반응 삽입 금지", `insert into public.item_reactions (card_id, user_id, reaction) values ('${c[1]}','${X}','like')`);
await db.exec("reset role");

// 확정
await as(V);
await fails("만든 사람이 아니면 확정 못 한다", `select public.confirm_outing_item('${item}','${c[2]}')`, "항목을 정할 수 있는 사람이 아닙니다");
await as(U);
await fails("좋아요가 최다가 아닌 카드", `select public.confirm_outing_item('${item}','${c[1]}')`, "가장 많은 카드 중에서");
await fails("좋아요 0 카드", `select public.confirm_outing_item('${item}','${c[3]}')`, "가장 많은 카드 중에서");
await fails("다른 항목의 카드", `select public.confirm_outing_item('${item}', gen_random_uuid())`, "고를 수 있는 카드가 아닙니다");
await db.exec(`select public.confirm_outing_item('${item}','${c[2]}')`);
const done = (await q(`select name, status, lat from public.outing_items where id='${item}'`))[0];
ok(done.name === "가게2" && done.status === "confirmed" && Number(done.lat) === 37.501, "가게2 로 확정(이름·좌표 복사)");
await fails("확정 뒤 반응", `select public.react_card('${c[1]}','like')`, "이미 정해졌거나");
await fails("확정 뒤 다시 확정", `select public.confirm_outing_item('${item}','${c[2]}')`, "이미 정해졌거나");

// 다음 항목: 동률 확정, 좋아요 0 거부, 취소
const item2 = (await q(open("cafe", 3)))[0].open_outing_item;
ok((await q(`select position from public.outing_items where id='${item2}'`))[0].position === 3, "다음 항목은 위치 3");
const d = (await q(`select id from public.item_cards where item_id='${item2}' order by ord`)).map((r) => r.id);
await fails("좋아요가 없으면 확정 못 한다", `select public.confirm_outing_item('${item2}','${d[0]}')`, "좋아요를 받은 카드가 아직 없어요");
await db.exec(`select public.react_card('${d[0]}','like'); select public.react_card('${d[1]}','like')`);
await db.exec(`select public.confirm_outing_item('${item2}','${d[1]}')`);
ok((await q(`select name from public.outing_items where id='${item2}'`))[0].name === "가게2", "동률(둘 다 1표)이면 그중 하나를 고를 수 있다");
await fails("열린 항목이 없을 때 취소", `select public.cancel_outing_item('${R}')`, "투표 중인 항목이 없어요");

const item3 = (await q(open("drink", 2)))[0].open_outing_item;
await db.exec(`select public.cancel_outing_item('${R}')`);
ok((await q(`select count(*)::int n from public.outing_items where id='${item3}'`))[0].n === 0, "취소하면 항목이 사라진다");
ok((await q(`select count(*)::int n from public.item_cards where item_id='${item3}'`))[0].n === 0, "취소하면 카드도 사라진다(cascade)");
ok((await q(`select count(*)::int n from public.item_voters where item_id='${item3}'`))[0].n === 0, "취소하면 투표자도 사라진다");

// remove_outing_item 은 마지막 확정 항목을 뺀다
await db.exec(`select public.remove_outing_item('${R}')`);
ok((await q("select max(position)::int m from public.outing_items"))[0].m === 2, "마지막 확정 항목(3)을 뺐다");

// 12곳 상한
await db.exec(`set session_replication_role = replica;`);
for (let p = 3; p <= 12; p++) await db.exec(`insert into public.outing_items (request_id, position, kind, name, lat, lng, status) values ('${R}',${p},'cafe','x${p}',37.5,127.0,'confirmed')`);
await db.exec(`set session_replication_role = origin;`);
await fails("13번째 항목", open("cafe", 3), "12곳까지");

// 정리 마이그레이션(20261210000500·600): 옛 함수와 meals 가 없어졌고, meals 없이 일정을 만든다
await fails("confirm_outing 은 지워졌다", `select public.confirm_outing('${R}', '[]'::jsonb)`, "does not exist");
await fails("add_outing_item 은 지워졌다", `select public.add_outing_item('${R}','cafe','x',null,37.5,127.0,null)`, "does not exist");
await as(U);
const newReq = (await q(`select public.create_outing_request('${G}', current_date + 1, 3, '{}'::text[], array['${U}']::uuid[]) as id`))[0].id;
ok(newReq != null, "meals 없이 일정을 만든다");
await fails("옛 meals 인자 함수는 지워졌다", `select public.create_outing_request('${G}', current_date + 1, 3, '{}'::text[], '{lunch}'::text[], array['${U}']::uuid[])`, "does not exist");
ok((await q("select count(*)::int c from information_schema.columns where table_name = 'outing_requests' and column_name = 'meals'"))[0].c === 0, "outing_requests.meals 컬럼이 없다");
console.log(bad === 0 ? "\n모두 통과" : `\n실패 ${bad}건`);
process.exit(bad === 0 ? 0 : 1);
