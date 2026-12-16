// 차 그림을 차 색으로 칠할 때 선·바퀴 색(대표 2026-12-16 "차색에 따라 선화색도 변화", "선화색 설정에 저장 3종류 정도 차량 밝은 색, 중간 색, 어두운 색에 따라").
// 선 색은 설정 › 견적 기준 › 수리 방법 › 그림 색·모양(MapLook.ink)에서 밝은·중간·어두운 차마다 고친다.
import { DEFAULT_LOOK, type InkBand, type MapLook } from "./method-reg";

const rgb = (hex: string) =>
  [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/** 상대 밝기(WCAG) 0~1 */
export function luminance(hex: string) {
  const [r, g, b] = rgb(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** 차 밝기 단계: 밝은 차(0.5 넘음, 흰색·은색), 어두운 차(0.18 아래, 검정·빨강·남색), 그 사이 중간(회색 등) */
export function bandOf(hex: string): InkBand {
  const l = luminance(hex);
  return l > 0.5 ? "light" : l < 0.18 ? "dark" : "mid";
}

/** 차 색 → 선 색(설정 값) */
export function inkOf(hex: string, ink: MapLook["ink"] = DEFAULT_LOOK.ink) {
  return ink[bandOf(hex)];
}

/** 칠한 차의 바퀴(타이어) 색: 차 색이 무엇이든 차체와 갈리는 중간 회색 한 가지(대표 2026-12-16 "타이어는 차량 색 안 칠해 지게", "아직도 타이어 칠해지는 것이 있네" — 검은 차에 짙은 회색 타이어가 차 색처럼 보였다) */
export function tireOf(_hex?: string) {
  return "#8E949B";
}
