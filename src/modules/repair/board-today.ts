// 오늘 현황(대표 2026-12-12 "현황에 오늘 현황 추가 입고, 출고, 지연, 작업중"): 작업 공정 화면·태블릿·휴대폰이 같은 숫자를 쓴다.
// 입고 = 오늘 들어온 수리 건, 출고 대기/완료 = 합격하고 아직 안 나간 수리 건 / 오늘 출고 처리 끝낸 수리 건(정비명세서 인도), 지연·작업 중은 작업 보드 차로 셈(todayCars).
import type { Db } from "@/db/client";
import { and, count, eq, gte, isNotNull, lt, ne } from "drizzle-orm";
import { repairOrder, repairStatement } from "@/db/schema";
import { seoulDate } from "@/modules/platform/time";

/** ready = 출고 대기(최종 검사·상품화 완료 합격, 아직 안 나감, 대표 2026-12-13 "출고 대기/완료") */
export type TodayFlow = { day: string; in: number; out: number; ready: number };

export async function todayFlow(db: Db, now = new Date(), branchId?: string | null): Promise<TodayFlow> {
  const day = seoulDate(now);
  const start = new Date(`${day}T00:00:00+09:00`);
  const end = new Date(start.getTime() + 86_400_000);
  const branch = branchId ? eq(repairOrder.branchId, branchId) : undefined;
  const [[inn], [out], [ready]] = await Promise.all([
    db
      .select({ n: count() })
      .from(repairOrder)
      .where(and(gte(repairOrder.inAt, start), lt(repairOrder.inAt, end), ne(repairOrder.status, "cancelled"), branch)),
    db
      .select({ n: count() })
      .from(repairStatement)
      .innerJoin(repairOrder, eq(repairOrder.id, repairStatement.repairOrderId))
      .where(and(isNotNull(repairStatement.deliveredAt), gte(repairStatement.deliveredAt, start), lt(repairStatement.deliveredAt, end), branch)),
    db.select({ n: count() }).from(repairOrder).where(and(eq(repairOrder.status, "ready"), branch)),
  ]);
  return { day, in: Number(inn?.n ?? 0), out: Number(out?.n ?? 0), ready: Number(ready?.n ?? 0) };
}

/** 작업 보드 차로 세는 오늘 현황: 지연 = 출고일 지난 진행 중 차, 작업 중 = 공정이 진행 중인 차 전체(작업 보드에 있는 차, 대표 2026-12-13 "작업 중은 공정진행중 전체차량") */
export function todayCars(cars: { late: boolean; cells: { startedAt: Date | null; endedAt: Date | null }[] }[]) {
  return {
    late: cars.filter((c) => c.late).length,
    working: cars.length,
  };
}
