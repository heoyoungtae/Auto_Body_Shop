// 차종 표(대표 2026-12-20): 제조사 → 차종(세대) → 부분변경(동력별). 차는 저절로 이어지고, 못 정하면 짝 확인에서 사람이 잇는다
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { stockItemFit, vehicle, vehicleMaker, vehicleModel, vehicleModelFl } from "@/db/schema";
import { deleteRow, linkFitModels, linkVehicleModels, listTree, pickModel, saveFl, unmatchedCars } from "@/modules/customer/models";
import { createConsultation, saveVehicle, type ConsultInput } from "@/modules/customer/service";
import { addFit, fitMatches, quickPart } from "@/modules/purchase/car-part";
import { bodyOf } from "@/modules/repair/body-map";
import { originOfCar } from "@/modules/repair/partner-rate-rules";
import { saveSharedBody } from "@/modules/repair/estimate-basis-store";
import { seedShop, testDb } from "./db";

let db: Db;
let ids: Awaited<ReturnType<typeof seedShop>>;
beforeEach(async () => {
  db = await testDb();
  ids = await seedShop(db);
});
const now = new Date("2026-12-20T01:00:00Z");
const consult = (plateNo: string, maker: string, model: string, year: number | undefined, phone = "010-1234-5678"): ConsultInput => ({
  newCustomer: { name: "홍길동", phone },
  consent: { required: true, photo: false, marketing: false, method: "phone" },
  newVehicle: { plateNo, model, maker, year },
  channel: "phone",
  damageTypes: ["긁힘"],
  damageParts: "앞 범퍼",
  methods: [],
  insurance: "self",
  result: "open",
});
const car = async (id: string) => (await db.select().from(vehicle).where(eq(vehicle.id, id)))[0];
const fl = async (name: string, gen: string) => {
  const rows = await db.select({ id: vehicleModelFl.id, modelId: vehicleModelFl.modelId, gen: vehicleModel.gen }).from(vehicleModelFl).innerJoin(vehicleModel, eq(vehicleModel.id, vehicleModelFl.modelId)).where(eq(vehicleModelFl.name, name));
  return rows.find((r) => r.gen === gen)!;
};

describe("차종 표", () => {
  it("처음 값: 제조사·차종·부분변경이 들어 있다(쏘렌토 UM 아래 더 뉴 쏘렌토)", async () => {
    const tree = await listTree(db);
    const kia = tree.find((k) => k.name === "기아")!;
    expect(kia.origin).toBe("dom");
    const um = kia.models.find((m) => m.name === "쏘렌토" && m.gen === "UM")!;
    expect(um.fls.map((f) => f.name)).toContain("더 뉴 쏘렌토");
  });

  it("새 차는 저절로 차종·부분변경에 이어지고, 연식이 없으면 짝 확인에 뜬다", async () => {
    const a = await createConsultation(db, ids.advisor, consult("11가1111", "기아", "더 뉴 쏘렌토", 2019), now);
    const va = await car(a.vehicleId!);
    const dn = await fl("더 뉴 쏘렌토", "UM");
    expect(va.flId).toBe(dn.id);
    expect(va.modelId).toBe(dn.modelId);
    const b = await createConsultation(db, ids.advisor, consult("22나2222", "기아", "쏘렌토", undefined, "010-2222-3333"), now);
    expect((await car(b.vehicleId!)).modelId).toBeNull();
    const u = await unmatchedCars(db);
    expect(u.map((x) => x.cars.map((c) => c.plateNo)).flat()).toContain("22나2222");
    // 사람이 부분변경을 고르면 차종도 함께 정해진다
    await pickModel(db, ids.owner, [b.vehicleId!], `fl:${dn.id}`, false);
    expect(await car(b.vehicleId!)).toMatchObject({ modelId: dn.modelId, flId: dn.id });
  });

  it("부분변경을 더하면 짝 없는 차가 이어지고, 이어진 차가 있으면 지우지 못한다", async () => {
    const [kgm] = await db.select().from(vehicleMaker).where(eq(vehicleMaker.name, "KG모빌리티"));
    const a = await createConsultation(db, ids.advisor, consult("33다3333", "KG모빌리티(쌍용)", "렉스턴 스포츠 칸", 2023), now);
    const va = await car(a.vehicleId!);
    expect(va.modelId).not.toBeNull();
    const m = (await db.select().from(vehicleModel).where(eq(vehicleModel.id, va.modelId!)))[0];
    expect(m.makerId).toBe(kgm.id);
    const fid = await saveFl(db, ids.owner, { modelId: m.id, name: "렉스턴 스포츠 칸", yearFrom: "2019", yearTo: "", power: "", aliases: [], note: "" });
    // 앱이 지은 짝은 표를 고치면 저절로 다시 맞춘다
    expect((await car(a.vehicleId!)).flId).toBe(fid);
    await expect(deleteRow(db, ids.owner, "fl", fid)).rejects.toThrow(/이어진 차가 1대/);
  });

  it("사람이 고른 짝은 앱이 다시 맞추지 않고, 연료가 하이브리드면 하이브리드 부분변경으로", async () => {
    const a = await createConsultation(db, ids.advisor, consult("44라4444", "기아", "K8", 2023), now);
    const k8 = await fl("K8", "GL3");
    const k8h = await fl("K8 하이브리드", "GL3");
    expect((await car(a.vehicleId!)).flId).toBe(k8.id);
    await db.update(vehicle).set({ fuel: "하이브리드" }).where(eq(vehicle.id, a.vehicleId!));
    await linkVehicleModels(db);
    expect((await car(a.vehicleId!)).flId).toBe(k8h.id);
    await pickModel(db, ids.owner, [a.vehicleId!], `fl:${k8.id}`, false);
    await linkVehicleModels(db);
    expect(await car(a.vehicleId!)).toMatchObject({ flId: k8.id, modelPick: true });
  });

  it("2단계: 차형·국산수입은 차종 표 값을 옮겨 두고, 차량 칸이 비면 그 값을 쓴다", async () => {
    const a = await createConsultation(db, ids.advisor, consult("55마5555", "쉐보레", "올란도", 2018), now);
    const v = await car(a.vehicleId!);
    expect(v).toMatchObject({ modelBody: "van", modelOrigin: "dom" });
    expect(bodyOf(v)).toBe("van"); // 이름 짐작(세단) 대신 차종 표
    expect(originOfCar({ ...v, origin: null })).toBe("dom");
    expect(originOfCar({ ...v, origin: "imp" })).toBe("imp"); // 차량 칸이 먼저
  });

  it("공용 그림(대표 2026-12-25): 차종 줄이 공용(승합)이면 설정에서 고른 그림, 아반떼 AD는 세단 전용", async () => {
    const a = await createConsultation(db, ids.advisor, consult("56마5656", "쉐보레", "올란도", 2018), now);
    const [row] = await db.select({ body: vehicleModel.bodyType }).from(vehicleModel).where(eq(vehicleModel.name, "올란도"));
    expect(row.body).toBe("*van");
    const [ad] = await db.select({ body: vehicleModel.bodyType }).from(vehicleModel).where(eq(vehicleModel.gen, "AD"));
    expect(ad.body).toBe("sedan");
    await saveSharedBody(db, { id: ids.owner, roles: ["owner" as const] }, { van: "minivan" }, now);
    await linkVehicleModels(db);
    const v = await car(a.vehicleId!);
    expect(v.modelBody).toBe("minivan");
    expect(bodyOf(v)).toBe("minivan");
  });

  it("2단계: 차량 칸에서 부분변경을 고르면 사람이 고른 짝, 비우면 앱이 다시 고르고 연료는 법정 표기", async () => {
    const a = await createConsultation(db, ids.advisor, consult("66바6666", "기아", "K8", 2023), now);
    const v = await car(a.vehicleId!);
    const k8h = await fl("K8 하이브리드", "GL3");
    await saveVehicle(db, ids.owner, v.customerId, { id: v.id, plateNo: v.plateNo, fuel: "가솔린", flId: k8h.id });
    expect(await car(v.id)).toMatchObject({ fuel: "휘발유", flId: k8h.id, modelPick: true });
    await saveVehicle(db, ids.owner, v.customerId, { id: v.id, plateNo: v.plateNo, fuel: "휘발유", flId: "" });
    expect(await car(v.id)).toMatchObject({ flId: (await fl("K8", "GL3")).id, modelPick: false });
  });

  it("2단계: 부품 맞는 차종은 같은 부분변경이면 연식이 달라도 맞고, 동력이 다르면 맞지 않는다", async () => {
    const k8 = await fl("K8", "GL3");
    const k8h = await fl("K8 하이브리드", "GL3");
    const f = { maker: "기아", model: "K8", generation: "GL3", yearFrom: 2022, yearTo: 2022, modelId: k8h.modelId, flId: k8h.id };
    expect(fitMatches(f, { maker: "기아", model: "K8", generation: "GL3", year: 2024, modelId: k8h.modelId, flId: k8h.id })).toBe(true);
    expect(fitMatches(f, { maker: "기아", model: "K8", generation: "GL3", year: 2022, modelId: k8.modelId, flId: k8.id })).toBe(false);
    // 부분변경을 모르는 차: 같은 차종 + 연식
    expect(fitMatches(f, { maker: "기아", model: "K8", generation: "GL3", year: 2022, modelId: k8.modelId, flId: null })).toBe(true);
    expect(fitMatches(f, { maker: "기아", model: "K8", generation: "GL3", year: 2023, modelId: k8.modelId, flId: null })).toBe(false);
  });

  it("2단계: 짝 없는 지난 부품 줄은 글로 짝짓고, 새로 더하는 줄은 차의 짝을 그대로 쓴다", async () => {
    const a = await createConsultation(db, ids.advisor, consult("77사7777", "기아", "더 뉴 쏘렌토", 2019), now);
    const v = await car(a.vehicleId!);
    const it1 = await quickPart(db, ids.owner, { name: "더 뉴 쏘렌토 앞범퍼", car: { maker: "기아", model: "더 뉴 쏘렌토", generation: null, year: 2019, modelId: v.modelId, flId: v.flId } }, now);
    const [f1] = await db.select().from(stockItemFit).where(eq(stockItemFit.itemId, it1.id));
    expect(f1.flId).toBe(v.flId);
    // 지난 줄(짝 없음): 쓴 차가 없으면 글로
    const it2 = await quickPart(db, ids.owner, { name: "더 뉴 쏘렌토 뒤범퍼", car: { maker: "기아", model: "더 뉴 쏘렌토", generation: null, year: 2018 } }, now);
    expect((await db.select().from(stockItemFit).where(eq(stockItemFit.itemId, it2.id)))[0].flId).toBeNull();
    await linkFitModels(db);
    expect((await db.select().from(stockItemFit).where(eq(stockItemFit.itemId, it2.id)))[0].flId).toBe(v.flId);
    // 같은 부분변경 다른 연식 차로 더하면 줄이 늘지 않는다
    await addFit(db, it1.id, { maker: "기아", model: "더 뉴 쏘렌토", generation: null, year: 2020, modelId: v.modelId, flId: v.flId });
    expect(await db.select().from(stockItemFit).where(eq(stockItemFit.itemId, it1.id))).toHaveLength(1);
    await expect(deleteRow(db, ids.owner, "fl", v.flId!)).rejects.toThrow();
  });
});
