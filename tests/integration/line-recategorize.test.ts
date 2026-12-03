// 기존 견적 줄 항목 구분 다시 분류(대표 2026-12-03): 승인·발급·출고한 견적도 금액은 그대로, 구분만. 정비명세서·거래명세서에 바로 반영, 감사 기록
import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { auditLog, estimate, estimateLine, repairStatement } from "@/db/schema";
import { tradeAmounts } from "@/modules/money/trade-statement";
import { totals } from "@/modules/repair/estimate-rules";
import { estimatesOfStatements, recategorizeLines, recategorizeView } from "@/modules/repair/line-recategorize";
import { approvedRepair } from "./flow";
import { seedShop, testDb } from "./db";

let db: Db;
let ids: Awaited<ReturnType<typeof seedShop>>;
beforeEach(async () => {
  db = await testDb();
  ids = await seedShop(db);
});
const now = new Date("2026-12-03T01:00:00Z");

describe("항목 구분 다시 분류", () => {
  it("승인한 견적의 줄 구분을 고치면 금액은 그대로, 정비명세서 내역도 같이, 감사 기록", async () => {
    const { roId, estimateId } = await approvedRepair(db, ids, now);
    const lines = await db.select().from(estimateLine).where(eq(estimateLine.estimateId, estimateId)).orderBy(estimateLine.seq);
    const approved = lines.filter((l) => l.approved);
    const labor = approved.find((l) => l.category !== "part")!;
    const part = approved.find((l) => l.category === "part");
    const t0 = totals(approved);
    // 발급한 정비명세서(승인 줄을 순서대로)
    const supply = t0.parts + t0.labor;
    await db.insert(repairStatement).values({ docNo: "IV-T-1", repairOrderId: roId, estimateId, laborWon: t0.labor, partsWon: t0.parts, vatWon: t0.vat, totalWon: t0.total, issuedOn: "2026-12-03", snapshot: { lines: approved.map((l) => ({ category: l.category, name: l.name, qty: l.qty, unitWon: l.unitWon, laborWon: l.laborWon })) } });
    const [st] = await db.select().from(repairStatement).where(eq(repairStatement.docNo, "IV-T-1"));
    const before = tradeAmounts(st.snapshot, supply);

    // 미리 보기: 규칙 제안이 함께 나온다
    const [v] = await recategorizeView(db, await estimatesOfStatements(db, [st.id]));
    expect(v.id).toBe(estimateId);
    expect(v.statementNos).toEqual(["IV-T-1"]);
    expect(v.lines.find((l) => l.id === labor.id)!.suggested).toBeTruthy();

    // 정비 기사는 못 고침
    await expect(recategorizeLines(db, { id: ids.tech1, roles: ["technician"] }, [{ lineId: labor.id, category: "spot" }])).rejects.toThrow(/구분/);
    // 부품 줄은 바꾸지 않고, 공임 줄을 부품으로 바꾸지 않는다
    if (part) await expect(recategorizeLines(db, { id: ids.account, roles: ["accounting"] }, [{ lineId: part.id, category: "etc" }])).rejects.toThrow(/부품 줄/);
    await expect(recategorizeLines(db, { id: ids.account, roles: ["accounting"] }, [{ lineId: labor.id, category: "part" }])).rejects.toThrow(/부품으로/);
    await expect(recategorizeLines(db, { id: ids.account, roles: ["accounting"] }, [{ lineId: labor.id, category: "x" }])).rejects.toThrow(/구분/);

    const to = labor.category === "spot" ? "detach" : "spot";
    // 회계 담당도 고칠 수 있다(월 마감·거래명세서). 같은 값은 세지 않는다
    expect(await recategorizeLines(db, { id: ids.account, roles: ["accounting"] }, [{ lineId: labor.id, category: to }, ...(part ? [{ lineId: part.id, category: "part" }] : [])])).toBe(1);
    expect(await recategorizeLines(db, { id: ids.account, roles: ["accounting"] }, [{ lineId: labor.id, category: to }])).toBe(0);

    const [after] = await db.select().from(estimateLine).where(eq(estimateLine.id, labor.id));
    expect(after).toMatchObject({ category: to, laborWon: labor.laborWon, approved: true, name: labor.name });
    const [e] = await db.select().from(estimate).where(eq(estimate.id, estimateId));
    expect(e.totalWon).toBe(t0.total);
    // 정비명세서 내역 → 거래명세서 항목별 금액이 옮겨 간다(합은 그대로)
    const [st2] = await db.select().from(repairStatement).where(eq(repairStatement.id, st.id));
    const amt = tradeAmounts(st2.snapshot, supply);
    const col = (c: string) => (c === "part" || c === "etc" || c === "outsource" ? "other" : c) as keyof typeof amt;
    expect(amt[col(to)]).toBe(before[col(to)] + labor.laborWon);
    expect(Object.values(amt).reduce((a, b) => a + b, 0)).toBe(supply);
    const [log] = await db.select().from(auditLog).where(and(eq(auditLog.action, "estimate.recategorize"), eq(auditLog.entityId, e.docNo)));
    expect(log.before).toEqual({ lines: [{ name: labor.name, category: labor.category }] });
    expect(log.after).toEqual({ lines: [{ name: labor.name, category: to }], statements: ["IV-T-1"] });
  });
});
