// 다른 화면에서 열었을 때 '돌아가기'를 연 화면으로(대표 2026-12-05 "매출처 원장에서 정비명세서 열고 돌아가면 다른 메뉴로 감").
// ?back= 은 앱 안 회계 화면 주소만 받는다(바깥 주소로 튀지 않게).
const LABELS: [RegExp, string][] = [
  [/^\/money\/accounts\/trade-docs\//, "거래명세서"],
  [/^\/money\/accounts\/ledger/, "매출처 원장"],
  [/^\/money\/payables\/ledger/, "매입처 원장"],
];

export function backFrom(back: string | undefined): { href: string; label: string } | null {
  if (!back || !back.startsWith("/money/") || back.startsWith("//") || /[\\\s]/.test(back)) return null;
  const hit = LABELS.find(([re]) => re.test(back));
  return hit ? { href: back, label: hit[1] } : null;
}
