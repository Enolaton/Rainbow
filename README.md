# Rainbow (무지개)

서로 다른 성향의 사람들이 모여 하나의 그룹을 이루고, 서울시 실시간 공공데이터(날씨·혼잡도·카드 결제)를 근거로 오늘 갈 곳을 추천받는 서비스.

기획안: https://claude.ai/artifact/FbrSxA8Vvuw6xRo5UFxRAr

## citydata 검증 스크립트

서울시 실시간 도시데이터 API가 장소별로 혼잡도·날씨·결제·문화행사 필드를 실제로 채워 주는지 확인한다. Node.js 18 이상, 추가 패키지 없음.

```powershell
Copy-Item .env.example .env   # 그다음 .env 에 SEOUL_API_KEY 입력
node scripts/check-citydata.mjs                          # 기본 장소 4곳
node scripts/check-citydata.mjs 강남역 "홍대 관광특구"       # 장소 지정 (장소명 또는 POI 코드)
node scripts/check-citydata.mjs --sample                 # 키 발급 전 동작 확인 (항상 같은 예시 장소가 옴)
```

- 원본 XML: `data/raw/citydata/` (커밋 제외)
- 요약표: `data/citydata-check.md`

## 웹 앱 (Next.js)

Next.js(App Router) + TypeScript + Tailwind, 배포는 Vercel, 백엔드는 Supabase.

```powershell
npm install
Copy-Item .env.example .env.local   # 그다음 .env.local 에 Supabase 값 입력
npm run dev                         # http://localhost:3000
```

- `src/lib/supabase/client.ts`: 브라우저용 Supabase 클라이언트
- `src/lib/supabase/server.ts`: 서버 컴포넌트·Route Handler용 Supabase 클라이언트

브랜치 구조: `main` ← `dev` ← `feature/*`. 기능 브랜치의 PR은 `dev`를 대상으로 연다.
