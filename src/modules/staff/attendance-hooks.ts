// 근태 확정 뒤처리(대표 2026-12-18 "작업시간 계산은 모두 이것과 연동"):
// 출퇴근 정정·연장이 확정(또는 취소 확정)되면 그 사람의 그날 끝난 공정 칸 시간을 새 출퇴근으로 다시 잰다.
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { approvalDoc } from "@/db/schema";
import { remeasureDay } from "@/modules/repair/cell-minutes";
import type { LeaveData } from "./attendance";

type Doc = typeof approvalDoc.$inferSelect;

export async function afterLeaveConfirmed(tx: Db, row: Doc) {
  let doc = row;
  if (row.cancelsId) {
    const [t] = await tx.select().from(approvalDoc).where(eq(approvalDoc.id, row.cancelsId));
    if (!t) return;
    doc = t;
  }
  const d = doc.data as LeaveData;
  if (!doc.drafterId || !d || (d.leaveKind !== "punch_fix" && d.leaveKind !== "overtime")) return;
  await remeasureDay(tx, doc.drafterId, d.fromDate);
}
