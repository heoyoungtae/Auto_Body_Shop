// 부품대기 출고·재입고(대표 2026-12-07): 부품이 늦으면 정비명세서 없이 차를 먼저 내보냈다가
// 부품이 오면 테크베이가 다시 상품화 접수하고 같은 수리 건으로 이어 받는다. 견적·명세서·청구는 끝난 뒤 한 번만.

/** 방문 한 번 사이의 '밖에 있던' 기록. backAt이 없으면 지금 밖에 있다 */
export type PartsOut = {
  /** 내보낸 때(ISO) */
  outAt: string;
  outBy: string;
  /** 기다리는 부품·까닭 */
  note: string;
  /** 차를 가져간 사람(업체 탁송 기사 등) 또는 세워 둔 구역(대표 2026-12-10 '가져간 사람은 차 가져간 사람 또는 구역') */
  receiver: string;
  /** 기다리는 부품의 견적 줄(estimate_line id, 대표 2026-12-10 '견적 부품 줄에서 고르기'). 예전 기록은 없음(note 글만) */
  lines?: string[];
  /** 일반 고객 선납(대표 2026-12-10 '일반 고객은 견적 금액 수납 후 출고'): 받은 방법·금액·함께 발행한 정비명세서 */
  prepaid?: { method: string; amountWon: number; statementNo: string; paymentNo?: string | null };
  /** 남은 공정(work_step id) */
  steps: string[];
  backAt?: string;
  backBy?: string;
  /** 재입고 때 이어 붙인 상품화 주문(portal_order id)·주문 번호 */
  orderId?: string;
  orderNo?: string;
};

/** 지금 밖에 있는 기록(마지막 줄에 backAt이 없을 때) */
export function currentOut(list: readonly PartsOut[] | null | undefined): PartsOut | null {
  const last = list?.length ? list[list.length - 1] : null;
  return last && !last.backAt ? last : null;
}

/** 지금 몇 번째 입고인지(1부터). 재입고할 때마다 1씩 는다 */
export function visitNo(list: readonly PartsOut[] | null | undefined): number {
  return 1 + (list ?? []).filter((o) => !!o.backAt).length;
}

/** 마지막으로 다시 들어온 때(관제 차는 이 뒤 출고 이후에 생긴 것만 따른다). 없으면 null */
export function lastOutAt(list: readonly PartsOut[] | null | undefined): Date | null {
  const last = list?.length ? list[list.length - 1] : null;
  return last ? new Date(last.outAt) : null;
}

/** 밖에 있던 시간(ms) — until까지(지금 밖이면 until까지 센다) */
export function awayMs(list: readonly PartsOut[] | null | undefined, until: Date): number {
  let ms = 0;
  for (const o of list ?? []) {
    const a = new Date(o.outAt).getTime();
    const b = o.backAt ? new Date(o.backAt).getTime() : until.getTime();
    if (b > a) ms += b - a;
  }
  return ms;
}

/** 공장에 있던 날수(입고~출고에서 밖에 있던 기간을 뺀다) */
export function inShopDays(inAt: Date, outAt: Date, list: readonly PartsOut[] | null | undefined): number {
  const ms = outAt.getTime() - inAt.getTime() - awayMs(list, outAt);
  return Math.max(0, Math.round((ms / 86400_000) * 10) / 10);
}

/** 밖에 있은 날수(화면 표시) */
export function awayDays(o: PartsOut, now: Date): number {
  return Math.max(0, Math.floor((now.getTime() - new Date(o.outAt).getTime()) / 86400_000));
}

/** 두 주문의 요청 글 비교: 앞 주문에 없던 새 줄(띄어쓰기 무시). 재입고 주문에 새 요청이 섞였는지 알리려고 */
export function newItems(before: readonly string[], after: readonly string[]): string[] {
  const k = (s: string) => s.replace(/\s+/g, "");
  const had = new Set(before.map(k));
  return after.filter((s) => s.trim() && !had.has(k(s)));
}

/** 부품대기 출고 기준(설정 › 작업·검사 기준 › 수리 없이 출고 탭 아래, app_config 'repair.parts_out') */
export type PartsOutConfig = {
  /** 일반 고객 선납 출고 때 정비명세서에 찍는 문구. {부품}·{도착} 자리에 기다리는 부품·도착 예정일이 들어간다 */
  prepayText: string;
};
export const DEFAULT_PARTS_OUT_CONFIG: PartsOutConfig = {
  prepayText: "아래 부품은 입고되는 대로 연락드려 해당 수리를 진행합니다. 대금은 선납되었습니다. 부품: {부품}{도착}",
};
export function cleanPartsOutConfig(x: unknown): PartsOutConfig {
  const o = (x ?? {}) as Partial<Record<keyof PartsOutConfig, unknown>>;
  const t = String(o.prepayText ?? "").trim().slice(0, 300);
  return { prepayText: t || DEFAULT_PARTS_OUT_CONFIG.prepayText };
}

/** 선납 문구 채우기: {부품} = 부품 이름들, {도착} = '(도착 예정 12-12)'(아는 날이 있을 때만) */
export function prepayLine(text: string, parts: readonly string[], eta: string | null): string {
  const p = parts.join(", ") || "—";
  const e = eta ? `(도착 예정 ${eta.slice(5)})` : "";
  return text.replaceAll("{부품}", p).replaceAll("{도착}", e);
}

/** 견적 부품 줄 하나의 지금 형편(발주·입고). 화면 딱지와 '기다릴 부품' 처음 고름에 쓴다 */
export type WaitPartState = "in" | "due" | "sent" | "none";
export type WaitPart = { id: string; name: string; state: WaitPartState; dueOn: string | null };

/** 발주 줄들로 그 부품의 형편: 다 들어옴 → in, 보낸 발주에 납기 → due, 보냄 → sent, 그 밖(발주 전·발주 없음) → none */
export function partState(qty: number, pos: readonly { status: string; dueOn: string | null; receivedQty: number }[]): { state: WaitPartState; dueOn: string | null } {
  const live = pos.filter((p) => p.status !== "cancelled");
  const got = live.reduce((s, p) => s + p.receivedQty, 0);
  if (live.length && got >= qty) return { state: "in", dueOn: null };
  const sent = live.filter((p) => ["sent", "partial", "received"].includes(p.status));
  if (sent.length) {
    const due = sent.map((p) => p.dueOn).filter((d): d is string => !!d).sort()[0] ?? null;
    return due ? { state: "due", dueOn: due } : { state: "sent", dueOn: null };
  }
  return { state: "none", dueOn: null };
}

/** 부품 딱지 글(대표 2026-12-10 시안: 도착 12-12 · 발주함 · 미발주 · 입고됨) */
export function partTag(p: { state: WaitPartState; dueOn: string | null }): string {
  if (p.state === "in") return "입고됨";
  if (p.state === "due") return `도착 ${p.dueOn!.slice(5)}`;
  if (p.state === "sent") return "발주함";
  return "미발주";
}

/** 기다릴 부품 가운데 가장 늦은 도착 예정일(문구 {도착}) */
export function lastEta(parts: readonly WaitPart[]): string | null {
  const d = parts.map((p) => p.dueOn).filter((x): x is string => !!x).sort();
  return d.length ? d[d.length - 1] : null;
}
