// 차량 색상 코드 표(대표 2026-12-18): 차량은 코드 줄을 불러오고, 한 코드를 여러 차종이 쓰고, 관제 도장 정보도 그 줄에
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { vehicle, vehicleColor, vehicleColorModel } from "@/db/schema";
import { deleteColor, listColors, putVehicleColor, saveColor, vehicleById } from "@/modules/customer/colors";
import { createConsultation, saveVehicle, type ConsultInput } from "@/modules/customer/service";
import { seedShop, testDb } from "./db";

let db: Db;
let ids: Awaited<ReturnType<typeof seedShop>>;
beforeEach(async () => {
  db = await testDb();
  ids = await seedShop(db);
});
const now = new Date("2026-12-18T01:00:00Z");
const consult = (plateNo: string, model: string, colorCode?: string, phone = "010-1234-5678"): ConsultInput => ({
  newCustomer: { name: "홍길동", phone },
  consent: { required: true, photo: false, marketing: false, method: "phone" },
  newVehicle: { plateNo, model, maker: "기아", year: 2022, colorCode },
  channel: "phone",
  damageTypes: ["긁힘"],
  damageParts: "앞 범퍼",
  methods: [],
  insurance: "self",
  result: "open",
});

describe("차량 색상 코드 표", () => {
  it("같은 코드를 쓰는 두 차종이 한 줄을 함께 쓰고, 차종이 저절로 더해진다", async () => {
    const a = await createConsultation(db, ids.advisor, consult("11가1111", "카니발", "swp"), now);
    const b = await createConsultation(db, ids.advisor, consult("22나2222", "K5", "SWP", "010-2222-3333"), now);
    const [va, vb] = [(await vehicleById(db, a.vehicleId!))!, (await vehicleById(db, b.vehicleId!))!];
    expect(va.colorCode).toBe("SWP");
    expect(va.colorId).toBe(vb.colorId);
    const [row] = await listColors(db);
    expect(row).toMatchObject({ maker: "기아", code: "SWP", cars: 2 });
    expect(row.models.sort()).toEqual(["K5", "카니발"]);
  });

  it("차량 칸에서 고친 색 이름·코트는 표 줄에 들어가 그 코드를 쓰는 모든 차에 보인다", async () => {
    const a = await createConsultation(db, ids.advisor, consult("11가1111", "카니발", "SWP"), now);
    const b = await createConsultation(db, ids.advisor, consult("22나2222", "K5", "SWP", "010-2222-3333"), now);
    const va = (await vehicleById(db, a.vehicleId!))!;
    await saveVehicle(db, ids.advisor, va.customerId, { id: va.id, plateNo: va.plateNo, colorCode: "SWP", colorName: "스노우 화이트 펄", coat: "3", gloss: "glossy", colorKind: "metal" });
    expect(await vehicleById(db, b.vehicleId!)).toMatchObject({ colorName: "스노우 화이트 펄", coat: 3, gloss: "glossy", colorKind: "metal" });
  });

  it("코드를 바꾸면 그 코드 줄을 불러오고, 그 줄에 이미 있는 값은 덮지 않는다", async () => {
    const a = await createConsultation(db, ids.advisor, consult("11가1111", "카니발", "ABP"), now);
    await saveColor(db, ids.owner, { maker: "기아", code: "SWP", name: "스노우 화이트 펄", coat: "3", gloss: "", kind: "metal", family: "white", hex: "", models: [], note: "" });
    const va = (await vehicleById(db, a.vehicleId!))!;
    // 화면은 지난 코드(ABP)의 값을 그대로 보낼 수 있다: 새 코드 줄의 값은 그대로
    await saveVehicle(db, ids.advisor, va.customerId, { id: va.id, plateNo: va.plateNo, colorCode: "SWP", colorName: "오로라 블랙 펄", coat: "2" });
    expect(await vehicleById(db, va.id)).toMatchObject({ colorCode: "SWP", colorName: "스노우 화이트 펄", coat: 3, colorFamily: "white" });
    // 쓰는 차가 없는 ABP 는 지울 수 있고, 쓰는 차가 있는 SWP 는 못 지운다
    const list = await listColors(db);
    await deleteColor(db, ids.owner, list.find((c) => c.code === "ABP")!.id);
    await expect(deleteColor(db, ids.owner, list.find((c) => c.code === "SWP")!.id)).rejects.toThrow(/1대/);
  });

  it("코드 모르는 차의 색은 전용 줄에 두고, 코드가 생기면 그 코드 줄로 옮긴다", async () => {
    const a = await createConsultation(db, ids.advisor, consult("11가1111", "카니발"), now);
    const v0 = (await vehicleById(db, a.vehicleId!))!;
    expect(v0.colorId).toBeNull();
    await putVehicleColor(db, v0, { colorName: "흰색", colorHex: ["#FFFFFF"] }, "fill");
    const v1 = (await vehicleById(db, v0.id))!;
    expect(v1).toMatchObject({ colorCode: null, colorName: "흰색", colorHex: ["#FFFFFF"] });
    expect(await listColors(db)).toHaveLength(0); // 코드 없는 줄은 표 목록에 안 보임
    // 관제에서 코드·계열이 옴(빈 칸만): 전용 줄이 그 코드 줄이 된다
    await putVehicleColor(db, v1, { colorCode: "SWP", colorName: "스노우 화이트 펄", colorFamily: "white", rscRaw: { color_code: "SWP" }, rscAt: now }, "fill");
    const v2 = (await vehicleById(db, v0.id))!;
    expect(v2).toMatchObject({ colorCode: "SWP", colorName: "흰색", colorFamily: "white" });
    expect(v2.colorId).toBe(v1.colorId);
    const [row] = await db.select().from(vehicleColor).where(eq(vehicleColor.id, v2.colorId!));
    expect(row.rscRaw).toEqual({ color_code: "SWP" });
    expect((await db.select().from(vehicleColorModel)).map((m) => m.model)).toEqual(["카니발"]);
    // 다른 차가 이미 SWP 줄이 있으면 그 줄로 옮기고 전용 줄은 지운다
    const b = await createConsultation(db, ids.advisor, consult("22나2222", "K5", undefined, "010-2222-3333"), now);
    const w0 = (await vehicleById(db, b.vehicleId!))!;
    await putVehicleColor(db, w0, { colorName: "흰" }, "fill");
    const w1 = (await vehicleById(db, w0.id))!;
    await putVehicleColor(db, w1, { colorCode: "swp" }, "fill");
    const w2 = (await vehicleById(db, w0.id))!;
    expect(w2.colorId).toBe(v2.colorId);
    expect(await db.select().from(vehicleColor).where(eq(vehicleColor.id, w1.colorId!))).toHaveLength(0);
    // 'fill' 은 이미 있는 코드를 바꾸지 않는다
    await putVehicleColor(db, w2, { colorCode: "ABP" }, "fill");
    expect((await vehicleById(db, w0.id))!.colorCode).toBe("SWP");
    expect((await db.select({ c: vehicle.colorId }).from(vehicle).where(eq(vehicle.id, w0.id)))[0].c).toBe(v2.colorId);
  });
});
