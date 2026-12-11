import { parseCategoryLabel } from "@/lib/category-color";

/** 큰 분류는 색 칩으로, 세부 분류는 옆에 글자로 보여 준다. 색만으로 구분하지 않도록 칩에도 글자가 들어 있다. */
export function CategoryLabel({ label, className }: { label: string | null | undefined; className?: string }) {
  const parsed = parseCategoryLabel(label);
  if (!parsed) return null;
  return (
    <p className={`flex flex-wrap items-center gap-1.5 text-sm text-zinc-500 ${className ?? ""}`}>
      <span className={`cat cat-${parsed.hue}`}>{parsed.group}</span>
      {parsed.detail && <span>{parsed.detail}</span>}
    </p>
  );
}
