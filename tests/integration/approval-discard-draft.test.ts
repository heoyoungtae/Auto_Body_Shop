import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { approvalDoc, expense } from "@/db/schema";
import { DISCARD_REASON, discardMyDraft } from "@/modules/approval/discard-draft";
import { createDraft, getDoc } from "@/modules/approval/service";
import { createExpense } from "@/modules/money/expense";
import { seedShop, testDb } from "./db";

let db: Db;
let ids: Awaited<ReturnType<typeof seedShop>>;
beforeEach(async () => {
  db = await testDb();
  ids = await seedShop(db);
});

const acct = () => ({ id: ids.account, roles: ["accounting" as const] });
const at = (d: string) => new Date(`${d}T01:00:00Z`);

describe("결재 문서 화면 '버리기'(대표 2026-12-16 \"버리기 버튼 없는데?\")", () => {
  it("올리지 못한 지출 결의는 버리면 결재 문서 '폐기'와 결의서 '취소'가 함께 남는다", async () => {
    const x = await createExpense(db, acct(), { category: "rent", supplierId: "", payeeName: "미래모터스", sourceKind: "none", sourceId: "", purpose: "임대료 (2026-12 정기 결의)", supplyWon: 4_000_000, vatWon: 400_000, evidenceKind: "tax_invoice", evidenceNo: "", evidenceOn: "2026-12-10", dueOn: "", payMethod: "transfer", files: [] }, at("2026-12-10"));
    // 예전 시각 비교 오류(PR #464)로 올리기가 실패해 '작성'만 남은 문서를 흉내 낸다
    await db.update(approvalDoc).set({ status: "draft" }).where(eq(approvalDoc.id, x.approvalDocId));
    await expect(discardMyDraft(db, { id: ids.owner, roles: ["owner"] }, x.approvalDocId)).rejects.toThrow(/쓴 사람/);
    await discardMyDraft(db, acct(), x.approvalDocId, at("2026-12-16"));
    expect((await getDoc(db, x.approvalDocId)).status).toBe("discarded");
    const [e] = await db.select().from(expense).where(eq(expense.approvalDocId, x.approvalDocId));
    expect(e.cancelReason).toBe(DISCARD_REASON);
    expect(e.cancelledBy).toBe(ids.account);
  });

  it("다른 문서는 결재 문서만 버리고, 이미 올린 문서·연장근무 지시는 버리지 않는다", async () => {
    const d = await createDraft(db, { formCode: "F-11-04", title: "출퇴근 정정", data: { leaveKind: "punch_fix", fromDate: "2026-12-02" }, drafterId: ids.tech1 });
    await discardMyDraft(db, { id: ids.tech1, roles: ["technician"] }, d.id);
    expect((await getDoc(db, d.id)).status).toBe("discarded");
    await expect(discardMyDraft(db, { id: ids.tech1, roles: ["technician"] }, d.id)).rejects.toThrow(/아직 올리지 않은/);
    const o = await createDraft(db, { formCode: "F-11-04", title: "연장근무 지시", data: { leaveKind: "overtime", orderedBy: ids.manager }, drafterId: ids.tech1 });
    await expect(discardMyDraft(db, { id: ids.tech1, roles: ["technician"] }, o.id)).rejects.toThrow(/연장근무/);
  });
});
