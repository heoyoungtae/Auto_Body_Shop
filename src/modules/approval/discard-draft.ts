// 결재 문서 화면의 '버리기'(대표 2026-12-16 "버리기 버튼 없는데?").
// 아직 올리지 않은 문서를 쓴 사람이 버린다. 지출 결의(F-12-01)·공문(F-Q-12)은 결재 문서 말고도
// 결의서·공문 기록이 따로 있어 결재 문서만 버리면 그쪽이 살아 남는다 → 그 화면의 취소·버리기를 그대로 불러 함께 거둔다.
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { corrDoc, expense } from "@/db/schema";
import type { Actor } from "@/modules/report/kit";
import { EXPENSE_FORM, cancelExpense } from "@/modules/money/expense";
import { discardLetter } from "@/modules/quality/corr";
import { UserError } from "@/modules/platform/errors";
import { getDoc, withdrawAndDiscard } from "./service";

/** 지출 결의서를 함께 취소할 때 남길 사유 */
export const DISCARD_REASON = "결재에 올리기 전 버림(결재 문서에서)";

export async function discardMyDraft(db: Db, actor: Actor, docId: string, now = new Date()) {
  const doc = await getDoc(db, docId);
  if (doc.status !== "draft") throw new UserError("아직 올리지 않은 문서만 버립니다");
  if (doc.drafterId !== actor.id) throw new UserError("쓴 사람만 버립니다");
  if ((doc.data as { orderedBy?: string }).orderedBy) throw new UserError("연장근무 지시는 출퇴근 화면에서 동의·거절로 답합니다");
  if (doc.formCode === EXPENSE_FORM) {
    const [e] = await db.select({ id: expense.id }).from(expense).where(eq(expense.approvalDocId, doc.id));
    if (e) return cancelExpense(db, actor, e.id, DISCARD_REASON, now);
  }
  if (doc.formCode === "F-Q-12") {
    const corrId = (doc.data as { corrId?: string }).corrId;
    if (corrId) {
      const [c] = await db.select({ id: corrDoc.id }).from(corrDoc).where(eq(corrDoc.id, corrId));
      if (c) return discardLetter(db, actor, c.id, now);
    }
  }
  await withdrawAndDiscard(db, doc.id, actor.id, now);
}
