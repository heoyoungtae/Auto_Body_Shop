// 부품대기 출고·재입고(대표 2026-12-07): 부품이 늦으면 정비명세서 없이 차를 먼저 내보냈다가
// 부품이 오면 테크베이가 다시 상품화 접수하고 같은 수리 건으로 이어 받는다. 견적·명세서·청구는 끝난 뒤 한 번만.

/** 방문 한 번 사이의 '밖에 있던' 기록. backAt이 없으면 지금 밖에 있다 */
export type PartsOut = {
  /** 내보낸 때(ISO) */
  outAt: string;
  outBy: string;
  /** 기다리는 부품·까닭 */
  note: string;
  /** 차를 가져간 사람(업체 탁송 기사 등) */
  receiver: string;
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
