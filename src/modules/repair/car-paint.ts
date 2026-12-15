// 차 그림을 차 색으로 칠할 때 선화 색(대표 2026-12-16 "차색에 따라 선화색도 변화").
// 밝은 차는 차 색을 어둡게(35%), 어두운 차는 차 색을 밝게(흰색 쪽 75%) — 바탕과 같은 계열이면서 선이 보이게.

const rgb = (hex: string) =>
  [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const hexOf = (c: number[]) =>
  "#" +
  c
    .map((v) => Math.round(v).toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase();

/** 상대 밝기(WCAG) 0~1 */
export function luminance(hex: string) {
  const [r, g, b] = rgb(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** 차 색 → 선화 색 */
export function inkOf(hex: string) {
  const c = rgb(hex);
  return luminance(hex) > 0.18
    ? hexOf(c.map((v) => v * 0.35))
    : hexOf(c.map((v) => v * 0.25 + 255 * 0.75));
}
