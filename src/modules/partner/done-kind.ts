// 상품화 완료 주문 구분(대표 2026-12-15 "수리없이 출고나 보증 건도 목록화할 수 있게", 시안 '진행').
// 화면과 서버가 같이 쓴다(DB 없음). 거래처 원장 '무상보증'과 같은 기준: 출고(정비명세서) 금액 0원 = 보증.

export const DONE_KINDS = { bill: "청구", norepair: "수리 없이 출고", warranty: "보증", wait: "출고 전" } as const;
export type DoneKind = keyof typeof DONE_KINDS;
export const isDoneKind = (s: string | undefined): s is DoneKind => !!s && s in DONE_KINDS;

export type DoneInfo = { kind: DoneKind; won: number | null; why: string; priorRo: { id: string; docNo: string } | null };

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
}): DoneInfo {
  if (a.noRepairReason != null || a.outsideReason != null) {
    const why = a.outsideReason != null ? `${a.outsideReason} · 상품화 앱에서만 완료` : a.noRepairReason || "";
    return { kind: "norepair", won: null, why, priorRo: null };
  }
  if (a.statementWon == null) return { kind: "wait", won: null, why: "", priorRo: null };
  if (a.statementWon === 0) return { kind: "warranty", won: 0, why: a.reworkReason ?? "", priorRo: a.priorRo ?? null };
  return { kind: "bill", won: a.statementWon, why: "", priorRo: null };
}

export function countKinds(xs: DoneInfo[]): Record<DoneKind, number> {
  const m: Record<DoneKind, number> = { bill: 0, norepair: 0, warranty: 0, wait: 0 };
  for (const x of xs) m[x.kind]++;
  return m;
}
