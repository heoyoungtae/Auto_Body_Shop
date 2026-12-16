import { josa } from "@/modules/platform/josa";
// 수리 없이 출고(대표 2026-12-10 "부품비가 너무 높아 수리하지 않고 출고"). 화면과 서버가 같이 쓴다(DB 없음).
// 수리 건 상태는 '취소'로 두고(통계·외상·수첩에서 이미 빠짐) 화면에는 '수리 없이 출고'로 보인다.
// 거래명세서·청구서에 올라가지 않는다(정비명세서를 만들지 않음). 견적 줄은 기록으로 남는다.
// 까닭 목록·같은 차 다시 왔을 때 알리는 날수는 설정 › 작업·검사 기준 › 수리 없이 출고(app_config 'repair.no_repair').

/** 까닭을 들은 방법 */
export const NO_REPAIR_VIA = { phone: "전화", kakao: "카톡" } as const;
export type NoRepairVia = keyof typeof NO_REPAIR_VIA;
export const isNoRepairVia = (s: string): s is NoRepairVia => s in NO_REPAIR_VIA;

export type NoRepair = {
  at: string;
  by: string;
  reason: string;
  /** 업체·고객 쪽 확인한 사람(그쪽 담당자) */
  confirmName: string | null;
  confirmVia: NoRepairVia | null;
  /** 닫기 전 상태(되짚어 볼 때) */
  fromStatus: string;
  /** 함께 정리한 것(화면·기록용) */
  estimates: string[];
  cancelledPos: string[];
  sentPos: string[];
  returned: { item: string; qty: number }[];
  startedSteps: string[];
};

export type NoRepairConfig = {
  reasons: string[];
  /** 같은 차가 이 날수 안에 다시 접수되면 알린다(0 = 알리지 않음) */
  recentDays: number;
};

export const DEFAULT_NO_REPAIR_CONFIG: NoRepairConfig = { reasons: ["부품비 과다", "업체·고객 거절", "부품 없음", "기타"], recentDays: 30 };

export function cleanNoRepairConfig(x: unknown): NoRepairConfig {
  const o = (x ?? {}) as Partial<Record<keyof NoRepairConfig, unknown>>;
  const reasons = Array.isArray(o.reasons) ? [...new Set(o.reasons.map((r) => String(r ?? "").trim().slice(0, 30)).filter(Boolean))].slice(0, 12) : [];
  const d = Number(o.recentDays);
  return {
    reasons: reasons.length ? reasons : DEFAULT_NO_REPAIR_CONFIG.reasons,
    recentDays: Number.isInteger(d) && d >= 0 && d <= 365 ? d : DEFAULT_NO_REPAIR_CONFIG.recentDays,
  };
}

/** 이 상태에서 '수리 없이 출고'를 할 수 있는가(출고 전이면 언제든). 안 되면 까닭 */
export function noRepairBlock(status: string, noRepair: unknown): string | null {
  if (noRepair) return "이미 수리 없이 출고했습니다";
  if (status === "delivered") return "이미 출고한 수리 건입니다";
  if (status === "cancelled") return "취소된 수리 건입니다";
  if (status === "ready") return "최종 검사에 합격한 차입니다. 출고 화면에서 내보내세요";
  return null;
}

/** 상품화 앱 결과보고서 특이사항에 적을 글(직원이 붙여 넣음) */
export const resultMemo = (reason: string) => `${reason.trim() || "수리 안 함"}${josa(reason.trim() || "수리 안 함", "으로")} 업체와 협의, 작업 없이 출고`;

/** 화면에 보일 수리 건 상태 이름 */
export function roStatusText(status: string, noRepair: unknown, label: Record<string, string>): string {
  return noRepair ? "수리 없이 출고" : (label[status] ?? status);
}

/** 그 수리 건으로 꺼내 쓴(사용) 부품을 품목별로 합친 순 수량(음수 = 나간 것). 되돌릴 것만(나간 것) 남긴다 */
export function partsToReturn(moves: { itemId: string; qty: number; amountWon: number | null }[]): { itemId: string; qty: number; unitWon: number }[] {
  const by = new Map<string, { qty: number; won: number }>();
  for (const m of moves) {
    const b = by.get(m.itemId) ?? { qty: 0, won: 0 };
    b.qty += m.qty;
    b.won += m.amountWon ?? 0;
    by.set(m.itemId, b);
  }
  return [...by.entries()].filter(([, b]) => b.qty < 0).map(([itemId, b]) => ({ itemId, qty: -b.qty, unitWon: Math.round(Math.abs(b.won / b.qty)) }));
}
