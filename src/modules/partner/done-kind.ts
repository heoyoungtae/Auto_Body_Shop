// 상품화 완료 주문 구분(대표 2026-12-15 "수리없이 출고나 보증 건도 목록화할 수 있게", 시안 '진행').
// 화면과 서버가 같이 쓴다(DB 없음). 거래처 원장 '무상보증'과 같은 기준: 출고(정비명세서) 금액 0원 = 보증.

export const DONE_KINDS = { bill: "청구", norepair: "수리 없이 출고", warranty: "보증", wait: "출고 전" } as const;
export type DoneKind = keyof typeof DONE_KINDS;
export const isDoneKind = (s: string | undefined): s is DoneKind => !!s && s in DONE_KINDS;

/** outAt: 출고 일시(ISO). 정비명세서 인도 시각, 수리 없이 출고는 그 처리 시각. 아직 출고 전이면 null(대표 2026-12-16 "불러온 일시 말고 출고 일시") */
export type DoneInfo = { kind: DoneKind; won: number | null; why: string; priorRo: { id: string; docNo: string } | null; outAt: string | null };

/**
 * 한 주문의 구분.
 * - 수리 없이 출고: 수리 건을 '수리 없이 출고'로 닫았거나, 우리 앱을 거치지 않고 상품화 앱에서만 끝난 주문
 * - 보증: 출고한 정비명세서 금액이 0원(보증 재작업)
 * - 청구: 출고한 정비명세서 금액이 있음
 * - 출고 전: 상품화 완료됐지만 아직 출고(정비명세서) 전
 */
export function doneKindOf(a: {
  noRepairReason: string | null;
  outsideReason: string | null;
  statementWon: number | null;
  priorRo?: { id: string; docNo: string } | null;
  reworkReason?: string | null;
  outAt?: string | null;
}): DoneInfo {
  const outAt = a.outAt ?? null;
  if (a.noRepairReason != null || a.outsideReason != null) {
    const why = a.outsideReason != null ? `${a.outsideReason} · 상품화 앱에서만 완료` : a.noRepairReason || "";
    return { kind: "norepair", won: null, why, priorRo: null, outAt };
  }
  if (a.statementWon == null) return { kind: "wait", won: null, why: "", priorRo: null, outAt: null };
  if (a.statementWon === 0) return { kind: "warranty", won: 0, why: a.reworkReason ?? "", priorRo: a.priorRo ?? null, outAt };
  return { kind: "bill", won: a.statementWon, why: "", priorRo: null, outAt };
}

export function countKinds(xs: DoneInfo[]): Record<DoneKind, number> {
  const m: Record<DoneKind, number> = { bill: 0, norepair: 0, warranty: 0, wait: 0 };
  for (const x of xs) m[x.kind]++;
  return m;
}

/** 출고 일시가 기간(서울 날짜 from~to, 둘 다 포함) 안인지. 기간이 없으면 모두, 기간이 있으면 출고 전(일시 없음)은 뺀다 */
export function outInPeriod(outAt: string | null, from: string | null, to: string | null, seoulDay: (iso: string) => string): boolean {
  if (!from && !to) return true;
  if (!outAt) return false;
  const d = seoulDay(outAt);
  return (!from || d >= from) && (!to || d <= to);
}
