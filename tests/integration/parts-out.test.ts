// 부품대기 출고·재입고(대표 2026-12-07 '같은 수리 건 이어가기'): 명세서 없이 먼저 내보내고, 다시 상품화 접수한 주문을 같은 수리 건에 2차로 이어 붙인다
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { consultation, customer, estimateLine, payment, portalOrder, repairOrder, repairStatement, roPhoto, workStep } from "@/db/schema";
import { createBusinessCustomer } from "@/modules/customer/service";
import { importTechbayOrders, portalOrderView, techbayLogin, techbayRequestCode } from "@/modules/partner/service";
import { needsTechbayCheck } from "@/modules/partner/techbay-check";
import { addPhoto, removePhoto } from "@/modules/repair/service";
import { createWorkOrder, workBoard } from "@/modules/repair/work";
import { backFromParts, partsOutTodos, resumeFromOrder, resumeHintOf, sendOutForParts } from "@/modules/repair/parts-out";
import { reworkHintOf } from "@/modules/repair/rework-store";
import { approvedRepair, WEBP } from "./flow";
import { seedShop, testDb } from "./db";

beforeAll(() => {
  process.env.STORAGE_DIR = mkdtempSync(join(tmpdir(), "abs-files-"));
});
let db: Db;
let ids: Awaited<ReturnType<typeof seedShop>>;
beforeEach(async () => {
  db = await testDb();
  ids = await seedShop(db);
});
const now = new Date("2026-11-10T01:00:00Z");
const later = (d: number) => new Date(now.getTime() + d * 86400_000);
const advisor = () => ({ id: ids.advisor, roles: ["advisor" as const] });
const boss = () => ({ id: ids.manager, roles: ["plant_manager" as const] });

/** 업체 고객 수리 건(테크베이처럼 끝난 뒤 한 번 청구) */
async function bizRepair(when: Date) {
  const r = await approvedRepair(db, ids, when);
  const [ro] = await db.select().from(repairOrder).where(eq(repairOrder.id, r.roId));
  await db.update(customer).set({ kind: "business" }).where(eq(customer.id, ro.customerId));
  return r;
}

function fakeTechbay(plate: string, items: string[]) {
  return (async (url: string) => {
    const u = String(url);
    const json = (body: unknown, headers: Record<string, string> = {}, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
    if (u.endsWith("/phone_number_verifications/request/")) return json({ hash_id: "h1" });
    if (u.endsWith("/login/")) return json({ reconditioning_shop_name: "외관수리" }, { "Set-Cookie": "sessionid=abc; Path=/" });
    if (u.includes("/reconditioning_orders/?")) return json({ results: [{ hash_id: "back1" }], next: null });
    if (u.includes("/reconditioning_orders/back1/"))
      return json({ car: { car_number: plate, model_part_name: "현대 아반떼", year: 2021, mileage: 45000 }, groups: [{ type_display: "판금/도색", items: items.map((content, i) => ({ hash_id: `I${i}`, content })) }], memo: "부품 입고" });
    return json({}, {}, 404);
  }) as unknown as typeof fetch;
}

describe("부품대기 출고·재입고", () => {
  it("일반 고객: 기다리는 부품은 견적 부품 줄에서 고르고, 승인 견적 금액을 받은 뒤 선납 문구가 든 정비명세서를 먼저 낸다(대표 2026-12-10)", async () => {
    const { roId, estimateId } = await approvedRepair(db, ids, now);
    await createWorkOrder(db, boss(), roId, now);
    const { waitPartsOf } = await import("@/modules/repair/parts-out");
    const parts = await waitPartsOf(db, roId);
    expect(parts.length).toBeGreaterThan(0);
    expect(parts[0].state).not.toBe("in");
    // 받은 방법을 안 고르면 못 내보낸다
    await expect(sendOutForParts(db, advisor(), roId, { lineIds: [parts[0].id], receiver: "고객 본인" }, later(1))).rejects.toThrow(/받은 방법/);
    const r = await sendOutForParts(db, advisor(), roId, { lineIds: [parts[0].id], receiver: "고객 본인", payMethod: "card" }, later(1));
    expect(r.prepaid?.amountWon).toBeGreaterThan(0);
    const [st] = await db.select().from(repairStatement).where(eq(repairStatement.repairOrderId, roId));
    const snap = st.snapshot as { pending?: { text: string; parts: string[] }; lines: { name: string }[] };
    expect(snap.pending?.parts).toEqual([parts[0].name]);
    expect(snap.pending?.text).toContain(parts[0].name);
    expect(snap.lines.some((l) => l.name.endsWith("(부품 입고 후 작업)"))).toBe(true);
    const pays = await db.select().from(payment).where(eq(payment.repairOrderId, roId));
    expect(pays.reduce((a, p) => a + p.amountWon, 0)).toBe(st.totalWon);
    const lines = await db.select().from(estimateLine).where(eq(estimateLine.estimateId, estimateId));
    expect(lines.length).toBeGreaterThan(0);
    const [ro] = await db.select().from(repairOrder).where(eq(repairOrder.id, roId));
    expect(ro.status).toBe("working");
    expect(ro.partsOut.at(-1)?.lines).toEqual([parts[0].id]);
  });

  it("먼저 출고하면 남은 공정에 표시하고 보드에서 빠지며, 다시 받으면 2차 입고로 이어 간다(명세서 없음)", async () => {
    const { roId } = await bizRepair(now);
    const { id: woId } = await createWorkOrder(db, boss(), roId, now);
    expect((await workBoard(db, now)).board.some((b) => b.id === woId)).toBe(true);
    await expect(sendOutForParts(db, advisor(), roId, { note: "", receiver: "" }, later(1))).rejects.toThrow(/부품/);
    const r = await sendOutForParts(db, advisor(), roId, { note: "앞범퍼 브래킷", receiver: "김기사" }, later(1));
    expect(r.steps).toBeGreaterThan(0);
    const steps = await db.select().from(workStep).where(eq(workStep.workOrderId, woId));
    expect(steps.filter((s) => !s.endedAt).every((s) => s.waitParts)).toBe(true);
    const [ro] = await db.select().from(repairOrder).where(eq(repairOrder.id, roId));
    expect(ro.status).toBe("working");
    expect(await db.select().from(repairStatement).where(eq(repairStatement.repairOrderId, roId))).toHaveLength(0);
    expect((await workBoard(db, later(1))).board.some((b) => b.id === woId)).toBe(false);
    expect((await partsOutTodos(db, later(9))).find((t) => t.href.includes(roId))?.when).toBe("late");
    // 밖에 있는 동안은 입고 사진을 못 올린다(1차 사진은 그대로)
    await expect(addPhoto(db, ids.advisor, roId, "front", WEBP)).rejects.toThrow();
    const b = await backFromParts(db, advisor(), roId, {}, later(5));
    expect(b.visit).toBe(2);
    expect((await db.select().from(workStep).where(eq(workStep.workOrderId, woId))).every((s) => !s.waitParts)).toBe(true);
    expect((await workBoard(db, later(5))).board.some((b2) => b2.id === woId)).toBe(true);
    // 2차 입고 사진은 따로 남고, 1차 같은 자리 사진을 지우지 않는다
    await addPhoto(db, ids.advisor, roId, "front", WEBP);
    const ps = await db.select().from(roPhoto).where(eq(roPhoto.repairOrderId, roId));
    expect(ps.filter((p) => p.slot === "front").map((p) => p.visit).sort()).toEqual([1, 2]);
    const firstFront = ps.find((p) => p.slot === "front" && p.visit === 1)!;
    await expect(removePhoto(db, ids.advisor, firstFront.id)).rejects.toThrow();
    await expect(backFromParts(db, advisor(), roId, {}, later(6))).rejects.toThrow(/나가 있는/);
  });

  it("다시 상품화 접수한 주문을 같은 수리 건에 이어 붙인다: 새 견적·작업 내용 확인 없음, 보증 재작업으로 보지 않음, 새 요청 줄은 알림", async () => {
    const { roId } = await bizRepair(now);
    await createWorkOrder(db, boss(), roId, now);
    await sendOutForParts(db, advisor(), roId, { note: "앞범퍼 브래킷", receiver: "" }, later(1));
    const f = fakeTechbay("12가3456", ["앞범퍼 - 한판도색", "뒷범퍼 - 부분도색"]);
    await techbayRequestCode(db, advisor(), "010-1234-5678", f);
    await techbayLogin(db, advisor(), "123456", f, later(5));
    const cid = await createBusinessCustomer(db, ids.advisor, { name: "피알앤디", phone: "", memo: "", bizNo: "220-81-62517", contactName: "김과장", taxEmail: "tax@example.com", payTerm: "next_day", payDay: 10, creditLimitWon: 1_000_000, invoiceMode: "monthly", portal: "techbay", portalUrl: "", portalNote: "" });
    const [made] = await importTechbayOrders(db, advisor(), cid, ["back1"], f, later(5));
    const hint = await resumeHintOf(db, made.consultId, later(5));
    expect(hint?.roId).toBe(roId);
    // 나가 있는 수리 건은 보증 재작업 후보가 아니다
    expect((await reworkHintOf(db, made.consultId, later(5)))?.prior ?? []).toEqual([]);
    const r = await resumeFromOrder(db, advisor(), made.consultId, roId, later(5));
    expect(r.visit).toBe(2);
    // 앞 수리 건은 상품화 주문이 아니었으니 모두 새 줄로 알린다(같은 주문 글이면 빠짐 — 단위 시험 newItems)
    expect(r.added).toHaveLength(2);
    const [o] = await db.select().from(portalOrder).where(eq(portalOrder.consultationId, made.consultId));
    expect(o.repairOrderId).toBe(roId);
    expect((await portalOrderView(db, { orderId: o.id }))?.ro?.id).toBe(roId);
    expect(await needsTechbayCheck(db, made.consultId)).toBe(false);
    const [c] = await db.select().from(consultation).where(eq(consultation.id, made.consultId));
    expect(c.result).toBe("converted");
    const [ro] = await db.select().from(repairOrder).where(eq(repairOrder.id, roId));
    expect(ro.partsOut.at(-1)?.orderNo).toBeTruthy();
    expect(await db.select().from(repairOrder).where(eq(repairOrder.vehicleId, ro.vehicleId))).toHaveLength(1);
    await expect(resumeFromOrder(db, advisor(), made.consultId, roId, later(6))).rejects.toThrow(/이미/);
  });
});
