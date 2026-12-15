// 시험 입력 수리 건 지우기(대표 요청 2026-12-02): 지울 목록 미리 보기 → 번호 확인 → 상담·견적·사진·서명까지 지우고 고객·차량은 남김
import { beforeEach, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { and, eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { auditLog, consultation, customer, estimate, estimateLine, instruction, repairOrder, roPhoto, vehicle } from "@/db/schema";
import { erasePlan, eraseTestRepair } from "@/modules/repair/erase-test";
import { consultErasePlan, eraseTestConsult } from "@/modules/customer/erase-consult";
import { createConsultation } from "@/modules/customer/service";
import { resolveStored } from "@/modules/platform/storage";
import { seedShop, testDb } from "./db";
import { approvedRepair, estimating } from "./flow";

let db: Db;
let ids: Awaited<ReturnType<typeof seedShop>>;
beforeEach(async () => {
  db = await testDb();
  ids = await seedShop(db);
});
const now = new Date("2026-11-22T02:00:00Z");
const owner = () => ({ id: ids.owner, roles: ["owner" as const] });

describe("시험 입력 수리 건 지우기", () => {
  it("목록을 보여 주고, 대표가 번호를 적어 확인하면 딸린 기록을 지운다", async () => {
    const { roId, estimateId } = await approvedRepair(db, ids, now);
    const other = await estimating(db, ids, now); // 같은 고객의 다른 건은 남아야 한다
    const [ro] = await db.select().from(repairOrder).where(eq(repairOrder.id, roId));
    const photoPaths = (await db.select({ p: roPhoto.path }).from(roPhoto).where(eq(roPhoto.repairOrderId, roId))).map((r) => r.p);
    expect(photoPaths.length).toBeGreaterThan(0);
    expect(existsSync(resolveStored(photoPaths[0]))).toBe(true);
    await db.insert(instruction).values({ docNo: "WI-2611-0001", title: "확인", dueOn: "2026-11-30", refType: "repair_order", refId: roId, refLabel: ro.docNo, issuedBy: ids.owner });

    const plan = await erasePlan(db, roId);
    expect(plan.blockers).toEqual([]);
    expect(plan.del.map((d) => d.label)).toEqual(expect.arrayContaining(["수리 건(입고 점검표·고객 서명)", "상담 일지", "견적서", "입고·손상 사진", "손상 진단"]));
    expect(plan.unlink).toEqual(["업무지시 WI-2611-0001"]);

    // 대표만, 번호를 그대로 적어야
    await expect(eraseTestRepair(db, { id: ids.manager, roles: ["plant_manager"] }, roId, { confirmNo: ro.docNo, reason: "시험" })).rejects.toThrow(/대표만/);
    await expect(eraseTestRepair(db, owner(), roId, { confirmNo: "RO-0000-0000", reason: "시험" })).rejects.toThrow(/그대로/);
    await expect(eraseTestRepair(db, owner(), roId, { confirmNo: ro.docNo, reason: " " })).rejects.toThrow(/까닭/);

    await eraseTestRepair(db, owner(), roId, { confirmNo: ro.docNo.toLowerCase(), reason: "시험 입력" });
    expect(await db.select().from(repairOrder).where(eq(repairOrder.id, roId))).toEqual([]);
    expect(await db.select().from(consultation).where(eq(consultation.id, ro.consultationId))).toEqual([]);
    expect(await db.select().from(estimate).where(eq(estimate.id, estimateId))).toEqual([]);
    expect(await db.select().from(estimateLine).where(eq(estimateLine.estimateId, estimateId))).toEqual([]);
    expect(await db.select().from(roPhoto).where(eq(roPhoto.repairOrderId, roId))).toEqual([]);
    expect(existsSync(resolveStored(photoPaths[0]))).toBe(false);
    // 고객·차량·다른 수리 건은 그대로
    expect((await db.select().from(customer).where(eq(customer.id, ro.customerId))).length).toBe(1);
    expect((await db.select().from(vehicle).where(eq(vehicle.id, ro.vehicleId))).length).toBe(1);
    expect((await db.select().from(repairOrder).where(eq(repairOrder.id, other))).length).toBe(1);
    // 업무지시는 남고 연결만 끊김
    const [ins] = await db.select().from(instruction).where(eq(instruction.docNo, "WI-2611-0001"));
    expect(ins.refId).toBeNull();
    expect(ins.refLabel).toContain("지운 시험 건");
    // 감사 로그
    const [log] = await db.select().from(auditLog).where(and(eq(auditLog.action, "repair.erase_test"), eq(auditLog.entityId, roId)));
    expect((log.before as { docNo: string }).docNo).toBe(ro.docNo);
    expect(log.after).toEqual({ reason: "시험 입력" });
  });

  it("출고한 건처럼 다른 장부에 이어진 건은 막는다", async () => {
    const roId = await estimating(db, ids, now);
    await db.update(repairOrder).set({ status: "delivered" }).where(eq(repairOrder.id, roId));
    const plan = await erasePlan(db, roId);
    expect(plan.blockers.join()).toMatch(/출고/);
    await expect(eraseTestRepair(db, owner(), roId, { confirmNo: plan.ro.docNo, reason: "시험" })).rejects.toThrow(/지울 수 없습니다/);
    expect((await db.select().from(repairOrder).where(eq(repairOrder.id, roId))).length).toBe(1);
  });
});

describe("시험 입력 상담 지우기", () => {
  const input = (name: string) => ({ newCustomer: { name, phone: "010-2222-7262" }, consent: { required: true, photo: false, marketing: false, method: "phone" as const }, newVehicle: { plateNo: "233하8141", model: "쏘렌토", year: 2021, options: [] }, channel: "phone" as const, damageTypes: ["긁힘"], damageParts: "후드", methods: [], insurance: "self" as const, result: "open" as const });

  it("입고 전 상담은 대표가 번호를 적어 확인하면 지우고 고객·차량은 남긴다", async () => {
    const c = await createConsultation(db, ids.advisor, input("시험고객"), now);
    const [row] = await db.select().from(consultation).where(eq(consultation.id, c.id));
    const plan = await consultErasePlan(db, c.id);
    expect(plan.blockers).toEqual([]);
    expect(plan.del[0].label).toBe("상담 일지");

    await expect(eraseTestConsult(db, { id: ids.manager, roles: ["plant_manager"] }, c.id, { confirmNo: row.docNo, reason: "시험" })).rejects.toThrow(/대표만/);
    await expect(eraseTestConsult(db, owner(), c.id, { confirmNo: "CS-0000-0000", reason: "시험" })).rejects.toThrow(/그대로/);

    await eraseTestConsult(db, owner(), c.id, { confirmNo: row.docNo.toLowerCase(), reason: "시험 입력" });
    expect(await db.select().from(consultation).where(eq(consultation.id, c.id))).toEqual([]);
    expect((await db.select().from(customer).where(eq(customer.id, row.customerId))).length).toBe(1);
    expect((await db.select().from(vehicle).where(eq(vehicle.id, row.vehicleId!))).length).toBe(1);
    const [log] = await db.select().from(auditLog).where(and(eq(auditLog.action, "consult.erase_test"), eq(auditLog.entityId, row.docNo)));
    expect(log.after).toEqual({ reason: "시험 입력" });
  });

  it("입고한 상담은 수리 건 지우기로 보낸다", async () => {
    const roId = await estimating(db, ids, now);
    const [ro] = await db.select().from(repairOrder).where(eq(repairOrder.id, roId));
    const plan = await consultErasePlan(db, ro.consultationId);
    expect(plan.blockers.join()).toMatch(/수리 건/);
    await expect(eraseTestConsult(db, owner(), ro.consultationId, { confirmNo: plan.cs.docNo, reason: "시험" })).rejects.toThrow(/지울 수 없습니다/);
  });
});
