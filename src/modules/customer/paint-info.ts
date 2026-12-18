// 차량 도장 정보(대표 2026-12-04 "색상 관련, 국산/수입 구분도 우리 앱 차량정보에 테크베이 차량정보를 입력할 수 있게"):
// 테크베이 관제 '차량 정보'의 색상·코트·광·색 종류·국산/수입을 같은 이름으로 담는다. 사람도 차량 칸에서 고친다.
import type { PaintGrade } from "@/modules/repair/labor";

export const COATS = { "1": "1코트", "2": "2코트", "3": "3코트" } as const;
export const GLOSS = { glossy: "유광", matte: "무광" } as const;
export const COLOR_KINDS = { solid: "솔리드", metal: "메탈·펄" } as const;
export type Gloss = keyof typeof GLOSS;
export type ColorKind = keyof typeof COLOR_KINDS;
export const isGloss = (s: unknown): s is Gloss =>
  typeof s === "string" && s in GLOSS;
export const isColorKind = (s: unknown): s is ColorKind =>
  typeof s === "string" && s in COLOR_KINDS;
export const coatOf = (v: unknown) => {
  const n = Number(String(v ?? "").replace(/\D/g, ""));
  return n >= 1 && n <= 3 ? n : null;
};

/** 관제 color_family 값 → 화면 글. 모르는 값은 그대로 */
export const COLOR_FAMILIES: Record<string, string> = {
  white: "흰색 계열",
  black: "검정 계열",
  graphite: "회색(그라파이트) 계열",
  silver: "은색 계열",
  red: "빨강 계열",
  blue: "파랑 계열",
  other: "기타",
};
export const familyText = (f: string | null | undefined) => (f ? (COLOR_FAMILIES[f] ?? f) : null);

type PaintInfo = {
  coat?: number | null;
  colorKind?: string | null;
  colorName?: string | null;
  options?: string[] | null;
};

/** 견적 도장 등급 기본값: 3코트(또는 3코트·무광 사양) → 3코트, 솔리드 → 솔리드, 메탈·펄 → 이름에 '펄'이면 펄 아니면 메탈릭. 모르면 메탈릭 */
export function gradeOf(v: PaintInfo): PaintGrade {
  if (v.coat === 3 || v.options?.includes("paint3")) return "tricoat";
  if (v.colorKind === "solid") return "solid";
  if (v.colorKind === "metal" && /펄|pearl/i.test(v.colorName ?? ""))
    return "pearl";
  return "metallic";
}

/** 한 줄 글: "스노우 화이트 펄 · 3코트 · 유광 · 메탈·펄" */
export function paintText(v: PaintInfo & { gloss?: string | null }) {
  return [
    v.colorName,
    v.coat ? COATS[String(v.coat) as keyof typeof COATS] : null,
    isGloss(v.gloss) ? GLOSS[v.gloss] : null,
    isColorKind(v.colorKind) ? COLOR_KINDS[v.colorKind] : null,
  ]
    .filter(Boolean)
    .join(" · ");
}
