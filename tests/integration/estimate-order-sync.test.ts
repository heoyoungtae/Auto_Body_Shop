// 견적이 바뀌면 자동 발주도 따라 바뀐다(대표 2026-12-17): 바꾼 부품은 새로 발주, 빠진 부품은 발주에서 빼거나(안 받은 것) 반품 전표(받은 것)
import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import * as schema from "@/db/schema";
import { getEstimate, issueEstimate, removeLine, reviewEstimate, reviseEstimate, saveLine, submitEstimate } from "@/modules/repair/estimate";
import { approveInStore } from "@/modules/repair/estimate-approval";
import { approvalGroups } from "@/modules/repair/estimate-rules";
import { approveOrder, getOrder, receiveOrder, saveOrderHeader, sendOrder, submitOrder } from "@/modules/purchase/order";
import { createSupplier, decideSupplier, evaluateInitial } from "@/modules/purchase/supplier";
import { matchOrders } from "@/modules/purchase/rules";
import { seedShop, testDb } from "./db";
import { approvedRepair, PNG } from "./flow";

let db: Db;
let ids: Awaited<ReturnType<typeof seedShop>>;
beforeEach(async () => {
  db = await testDb();
  ids = await seedShop(db);
});
const now = new Date("2026-11-09T01:00:00Z");
const owner = () => ({ id: ids.owner, roles: ["owner" as const] });
const manager = () => ({ id: ids.manager, roles: ["plant_manager" as const] });
const tech = () => ({ id: ids.tech1, roles: ["technician" as const] });
const advisor = () => ({ id: ids.advisor, roles: ["advisor" as const] });

async function supplierOk(name: string) {
  const id = await createSupplier(db, manager(), { name, bizNo: "", kinds: ["parts"], items: "", contactName: "", phone: "", email: "", leadDays: 2, returnTerms: "", docs: ["biz", "price"], note: "" }, now);
  await evaluateInitial(db, manager(), id, { scores: { quality: 25, delivery: 20, price: 15, docs: 15, safety: 8 }, note: "" }, now);
  await decideSupplier(db, owner(), id, true, "", now);
  return id;
}

/** 변경 견적: 고칠 차수를 열고 fix로 고친 뒤 발급·승인 */
async function changeOrder(estimateId: string, fix: (id: string) => Promise<void>) {
  const r = await reviseEstimate(db, advisor(), estimateId, now);
  await fix(r.id);
  await submitEstimate(db, advisor(), r.id, now);
  await reviewEstimate(db, manager(), r.id, true, "", now);
  await issueEstimate(db, advisor(), r.id, now);
  const e = await getEstimate(db, r.id);
  await approveInStore(db, advisor(), r.id, { groups: approvalGroups(e.lines).map((g) => g.key), name: "홍길동", signaturePng: PNG }, now);
  return r.id;
}

const ordersOf = (roId: string) => db.select().from(schema.purchaseOrder).where(eq(schema.purchaseOrder.repairOrderId, roId));
const linesOf = async (roId: string) => {
  const out: { po: string; status: string; name: string; qty: number }[] = [];
  for (const o of await ordersOf(roId)) for (const l of (await getOrder(db, o.id)).lines) out.push({ po: o.docNo, status: o.status, name: l.name, qty: l.qty });
  return out;
};

describe("견적 ↔ 발주 맞추기", () => {
  it("규칙: 같은 줄이어도 품목이 바뀌면 새 부품, 줄을 새로 넣어도 같은 부품이면 그대로, 수량 늘면 차이만", () => {
    const have = (poLineId: string, root: string, itemId: string, live = 1) => ({ poLineId, root, itemId, name: itemId, live });
    const need = (lineId: string, root: string, itemId: string, qty = 1) => ({ lineId, root, itemId, name: itemId, qty });
    // 범퍼 줄을 가니쉬로 고침(같은 처음 줄 r1): 범퍼 발주는 남는 것, 가니쉬는 모자란 것
    let m = matchOrders([need("n1", "r1", "garnish")], [have("p1", "r1", "bumper")]);
    expect([...m.short]).toEqual([["n1", 1]]);
    expect([...m.excess]).toEqual([["p1", 1]]);
    // 줄을 지우고 같은 부품을 새 줄로: 그대로
    m = matchOrders([need("n2", "r9", "bumper")], [have("p1", "r1", "bumper")]);
    expect([m.short.size, m.excess.size]).toEqual([0, 0]);
    // 수량 1 → 3: 2개만 더
    m = matchOrders([need("n1", "r1", "bumper", 3)], [have("p1", "r1", "bumper")]);
    expect([...m.short]).toEqual([["n1", 2]]);
    // 수량 3 → 1: 2개 남음
    m = matchOrders([need("n1", "r1", "bumper", 1)], [have("p1", "r1", "bumper", 3)]);
    expect([...m.excess]).toEqual([["p1", 2]]);
  });

  it("안 보낸 발주: 부품을 바꾸면 앞 부품 줄은 빠지고(발주서 취소) 새 부품 발주서가 생긴다", async () => {
    const { roId, estimateId } = await approvedRepair(db, ids, now);
    const before = await linesOf(roId);
    expect(before.length).toBeGreaterThan(0);
    const e1 = await getEstimate(db, estimateId);
    const part = e1.lines.find((l) => l.category === "part")!;
    await changeOrder(estimateId, async (id) => {
      const l = (await getEstimate(db, id)).lines.find((x) => x.name === part.name)!;
      await saveLine(db, advisor(), id, { id: l.id, payer: l.payer, category: "part", name: "운전석 하단 가니쉬", partCode: "A", partNo: "", qty: 1, unitWon: 4_300, laborMinutes: null, laborWon: null, note: "", autoItem: true }, now);
    });
    const after = await linesOf(roId);
    // 앞 부품은 살아 있는 발주에 없고, 새 부품은 작성 중 발주서에 있다
    expect(after.filter((x) => x.status !== "cancelled" && x.name === part.name)).toEqual([]);
    expect(after.filter((x) => x.status === "draft" && x.name.startsWith("운전석 하단 가니쉬")).length).toBe(1);
    if (before.length === 1) expect((await ordersOf(roId)).some((o) => o.status === "cancelled" && o.cancelReason?.includes("빠진 부품"))).toBe(true);
    // 공장장 알림
    const notes = await db.select().from(schema.notification).where(eq(schema.notification.userId, ids.manager));
    expect(notes.some((n) => n.title.includes("빠진 부품"))).toBe(true);
  });

  it("입고 끝: 견적에서 지운 부품은 반품 전표(작성 중)가 생기고, 수량을 늘리면 늘어난 만큼만 발주한다", async () => {
    const { roId, estimateId } = await approvedRepair(db, ids, now);
    const [po] = await ordersOf(roId);
    const sup = await supplierOk("태양상사");
    await saveOrderHeader(db, manager(), po.id, { supplierId: sup, dueOn: "2026-11-12", note: "" }, now);
    await submitOrder(db, manager(), po.id, false, now);
    await approveOrder(db, owner(), po.id, true, "", now);
    await sendOrder(db, manager(), po.id, { via: "phone", replyDueOn: "" }, now);
    const pls = (await getOrder(db, po.id)).lines;
    await receiveOrder(db, tech(), po.id, { lines: pls.map((x) => ({ lineId: x.id, ok: x.qty, bad: 0 })), checks: ["match", "look", "pack"], badNote: "", needNc: false }, now);
    const e1 = await getEstimate(db, estimateId);
    const part = e1.lines.find((l) => l.category === "part")!;
    const poName = pls.find((x) => x.estimateLineId === part.id)!.name;
    // 1) 수량 1 → 3: 늘어난 2개만 새 발주서
    const e2 = await changeOrder(estimateId, async (id) => {
      const l = (await getEstimate(db, id)).lines.find((x) => x.name === part.name)!;
      await saveLine(db, advisor(), id, { id: l.id, payer: l.payer, category: "part", name: l.name, partCode: l.partCode ?? "D", partNo: "", qty: 3, unitWon: l.unitWon, laborMinutes: null, laborWon: null, note: "", stockItemId: l.stockItemId }, now);
    });
    let drafts = (await linesOf(roId)).filter((x) => x.status === "draft");
    expect(drafts.map((x) => x.qty)).toEqual([2]);
    expect(await db.select().from(schema.purchaseReturn)).toEqual([]);
    // 2) 그 부품을 견적에서 지움: 안 보낸 2개 발주서는 취소, 받은 1개는 반품 전표(작성 중)
    await changeOrder(e2, async (id) => {
      const l = (await getEstimate(db, id)).lines.find((x) => x.name === part.name)!;
      await removeLine(db, advisor(), id, l.id);
    });
    drafts = (await linesOf(roId)).filter((x) => x.status === "draft");
    expect(drafts).toEqual([]);
    const rts = await db.select().from(schema.purchaseReturn).where(eq(schema.purchaseReturn.orderId, po.id));
    expect(rts.length).toBe(1);
    expect(rts[0].status).toBe("draft");
    expect(rts[0].lines.map((x) => [x.name, x.qty])).toEqual([[poName, 1]]);
    expect(rts[0].reason).toContain("빠진 부품");
    // 받은 발주서는 그대로(입고 끝)
    expect((await ordersOf(roId)).find((o) => o.id === po.id)!.status).toBe("received");
    expect((await ordersOf(roId)).filter((o) => o.status === "cancelled").length).toBe(1);
    // 같은 견적을 다시 맞춰도 더 생기지 않는다(이미 반품 전표에 담은 수량은 빠진 것으로 봄)
    const { syncOrdersToEstimate } = await import("@/modules/purchase/estimate-sync");
    const [cur] = await db.select().from(schema.estimate).where(eq(schema.estimate.status, "accepted"));
    const again = await syncOrdersToEstimate(db, cur.id, ids.manager, now);
    expect([again.poId, again.returns.length, again.trimmed.length, again.cancelled.length]).toEqual([null, 0, 0, 0]);
    const { orderGapOf } = await import("@/modules/purchase/order-match");
    expect(await orderGapOf(db, roId)).toBeNull();
  });

  it("전에 승인해 어긋난 채 남은 건: 수리 건에서 어긋남을 보이고, 견적대로 맞추면 발주서가 생긴다", async () => {
    const { roId, estimateId } = await approvedRepair(db, ids, now);
    const { orderGapOf } = await import("@/modules/purchase/order-match");
    const { syncOrdersToEstimate } = await import("@/modules/purchase/estimate-sync");
    expect(await orderGapOf(db, roId)).toBeNull();
    // 예전처럼 새 부품 발주가 안 된 상태: 자동 발주서를 없앤다
    for (const o of await ordersOf(roId)) {
      await db.delete(schema.purchaseLine).where(eq(schema.purchaseLine.orderId, o.id));
      await db.delete(schema.purchaseOrder).where(eq(schema.purchaseOrder.id, o.id));
    }
    const gap = await orderGapOf(db, roId);
    expect(gap?.estimateId).toBe(estimateId);
    expect(gap?.add.length).toBeGreaterThan(0);
    expect(gap?.drop).toEqual([]);
    const r = await syncOrdersToEstimate(db, gap!.estimateId, ids.manager, now);
    expect(r.poId).not.toBeNull();
    expect(await orderGapOf(db, roId)).toBeNull();
  });
});
