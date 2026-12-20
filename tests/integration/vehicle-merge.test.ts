// 차종 표 3단계(대표 2026-12-21): 3코트 수리 사양 없앰·입고 때 수리 사양 한 번 확인·차대번호 겹침 막기·같은 차로 합치기
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { auditLog, consultation, repairOrder, vehicle } from "@/db/schema";
import { mergeVehicles } from "@/modules/customer/merge";
import { gradeOf } from "@/modules/customer/paint-info";
import { createConsultation, saveVehicle } from "@/modules/customer/service";
import { VEHICLE_OPTIONS } from "@/modules/customer/generations";
import { saveIntake, startRepair } from "@/modules/repair/service";
import { seedShop, testDb } from "./db";

let db: Db;
let ids: Awaited<ReturnType<typeof seedShop>>;
beforeEach(async () => {
  db = await testDb();
  ids = await seedShop(db);
});
const now = new Date("2026-12-21T01:00:00Z");
const consult = (plateNo: string, phone = "010-1234-5678", vin?: string) =>
  createConsultation(db, ids.advisor, { newCustomer: { name: "홍길동", phone }, consent: { required: true, photo: false, marketing: false, method: "phone" }, newVehicle: { plateNo, model: "아반떼", maker: "현대", year: 2021, vin }, channel: "phone", damageTypes: ["긁힘"], damageParts: "앞 범퍼", methods: [], insurance: "self", result: "open" }, now);
const carOf = async (plate: string) => (await db.select().from(vehicle).where(eq(vehicle.plateNo, plate)))[0];
const intakeIn = (extra: object = {}) => ({ mileage: 45000, bodyNotes: [], warningLights: "", marks: [], valuables: "", valuablesNone: true, devices: [], keyCount: 1, keyTag: "", coversOn: true, parkSpot: "", delivered: false, driverName: "", intakeNote: "", agreeChecked: true, agreeMove: true, signerName: "홍길동", ...extra });

describe("3코트는 색상 표로만", () => {
  it("수리 사양에 3코트가 없고, 등급은 코트 3 또는 무광", () => {
    expect(Object.keys(VEHICLE_OPTIONS)).not.toContain("paint3");
    expect(gradeOf({ coat: 3 })).toBe("tricoat");
    expect(gradeOf({ coat: 2, gloss: "matte", colorKind: "metal" })).toBe("tricoat");
    expect(gradeOf({ coat: 2, gloss: "glossy", colorKind: "solid" })).toBe("solid");
  });
});

describe("입고 때 수리 사양 한 번 확인", () => {
  it("보인 칸을 저장하면 차량 수리 사양·확인한 때가 남고, 안 보인 칸(undefined)은 그대로", async () => {
    const c = await consult("12가3456");
    const { id } = await startRepair(db, ids.advisor, c.id, now);
    await saveIntake(db, ids.advisor, id, intakeIn(), now);
    let v = await carOf("12가3456");
    expect(v.optionsCheckedAt).toBeNull();
    await saveIntake(db, ids.advisor, id, intakeIn({ vehOptions: ["bsd", "paint3", "pdc_rear"] }), now);
    v = await carOf("12가3456");
    expect(v.options).toEqual(["bsd", "pdc_rear"]);
    expect(v.optionsCheckedAt).not.toBeNull();
    // 아무것도 없다고 확인해도 '확인함'
    await saveIntake(db, ids.advisor, id, intakeIn({ vehOptions: [] }), now);
    v = await carOf("12가3456");
    expect(v.options).toEqual([]);
    expect(v.optionsCheckedAt).not.toBeNull();
  });
});

describe("차대번호·같은 차로 합치기", () => {
  const VIN = "KMHLN41BBMU123456";
  it("차대번호는 적었을 때만 겹치지 않게(DB가 막음), 비운 차는 여러 대", async () => {
    await consult("12가3456");
    await consult("34나5678", "010-2222-3333");
    const a = await carOf("12가3456");
    await db.update(vehicle).set({ vin: VIN }).where(eq(vehicle.id, a.id));
    const b = await carOf("34나5678");
    await expect(db.update(vehicle).set({ vin: VIN }).where(eq(vehicle.id, b.id))).rejects.toThrow();
    await expect(saveVehicle(db, ids.advisor, b.customerId, { id: b.id, plateNo: b.plateNo, vin: VIN })).rejects.toThrow(/같은 차로 합치기/);
  });

  it("옛 줄의 상담·수리 기록을 옮기고 빈 칸만 채운 뒤 옛 줄을 지운다", async () => {
    const old = await consult("12가3456", "010-1234-5678", VIN);
    await db.update(vehicle).set({ options: ["bsd"], mileage: 50000 }).where(eq(vehicle.plateNo, "12가3456"));
    await startRepair(db, ids.advisor, old.id, now);
    const fresh = await consult("123가4567");
    const keep = await carOf("123가4567");
    const drop = await carOf("12가3456");
    expect(keep.vin).toBeNull();
    const r = await mergeVehicles(db, ids.advisor, keep.id, " 12가3456 ");
    expect(r.moved.consultation).toBe(1);
    expect(r.moved.repair_order).toBe(1);
    expect(await carOf("12가3456")).toBeUndefined();
    const k = await carOf("123가4567");
    expect(k.vin).toBe(VIN);
    expect(k.options).toEqual(["bsd"]);
    expect(k.mileage).toBe(50000);
    const cs = await db.select({ v: consultation.vehicleId }).from(consultation);
    expect(cs.every((x) => x.v === keep.id)).toBe(true);
    expect((await db.select({ v: repairOrder.vehicleId }).from(repairOrder)).every((x) => x.v === keep.id)).toBe(true);
    const [a] = await db.select().from(auditLog).where(eq(auditLog.action, "vehicle.merge"));
    expect(a.entityId).toBe("123가4567");
    expect((a.before as { drop: { id: string } }).drop.id).toBe(drop.id);
    expect(fresh.id).toBeTruthy();
  });

  it("차대번호가 서로 다르면·같은 줄이면·없는 번호면 합치지 않는다", async () => {
    await consult("12가3456", "010-1234-5678", VIN);
    await consult("123가4567", "010-1234-5678", "KNAKU811DJ5123456");
    const keep = await carOf("123가4567");
    await expect(mergeVehicles(db, ids.advisor, keep.id, "12가3456")).rejects.toThrow(/차대번호가 다릅니다/);
    await expect(mergeVehicles(db, ids.advisor, keep.id, "123가4567")).rejects.toThrow(/같은 차량/);
    await expect(mergeVehicles(db, ids.advisor, keep.id, "99가9999")).rejects.toThrow(/없습니다/);
    expect(await carOf("12가3456")).toBeDefined();
  });
});
