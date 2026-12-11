/** 카카오 음식점 분류("한식 · 곰탕")의 큰 분류에 칩 색을 정한다. 값은 globals.css 의 .cat-{hue} 와 짝이다. */
export type CategoryHue = "coral" | "blue" | "purple" | "amber" | "pink" | "green" | "teal" | "gray";

const RULES: [RegExp, CategoryHue][] = [
  [/한식|국밥|찌개|백반|고기|구이/, "coral"],
  [/일식|초밥|돈까스|라멘|참치/, "blue"],
  [/양식|이탈리|피자|파스타|햄버거|스테이크/, "purple"],
  [/중식|중국|마라|훠궈/, "amber"],
  [/분식|떡볶이|김밥/, "pink"],
  [/아시아|베트남|태국|인도|동남아/, "green"],
  [/카페|커피|디저트|베이커리|제과/, "teal"],
  [/술집|호프|주점|바|와인|맥주|포차/, "purple"],
  [/치킨|패스트|도시락|뷔페|샐러드|채식/, "green"],
];

/** "한식 · 곰탕" → { group: "한식", detail: "곰탕", hue: "coral" }. 구분자가 없으면 전체를 큰 분류로 본다. */
export function parseCategoryLabel(label: string | null | undefined): { group: string; detail: string; hue: CategoryHue } | null {
  const text = (label ?? "").trim();
  if (!text) return null;
  const [group, ...rest] = text.split(/\s*·\s*/);
  const hue = RULES.find(([re]) => re.test(group))?.[1] ?? "gray";
  return { group, detail: rest.join(" · "), hue };
}
