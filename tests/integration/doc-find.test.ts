// 메뉴 찾기 칸 전표번호 바로 가기(대표 요청 2026-12-04): 전체·일부 번호로 찾고, 권한 없는 전표는 안 보인다
import { beforeEach, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { createConsultation } from "@/modules/customer/service";
import { docFind, docNoPattern } from "@/modules/platform/doc-find";
import { startRepair } from "@/modules/repair/service";
import { seedShop, testDb } from "./db";

let db: Db;
let ids: Awaited<ReturnType<typeof seedShop>>;
beforeEach(async () => {
  db = await testDb();
  ids = await seedShop(db);
});

const consent = { required: true, photo: false, marketing: false, method: "phone" as const };
const base = { channel: "phone" as const, damageTypes: ["찌그러짐"], damageParts: "앞 범퍼", methods: [], insurance: "self" as const, result: "open" as const };

it("전표번호 모양 읽기", () => {
  const re = (q: string) => (docNoPattern(q) ? new RegExp(docNoPattern(q)!.re) : null);
  expect(re("ES-2612-0037")!.test("ES-2612-0037")).toBe(true);
  expect(re("ES-2612-0037")!.test("RO-2612-0037")).toBe(false);
  expect(re("es26120037")!.test("ES-2612-0037")).toBe(true);
  expect(re("2612-0025")!.test("RO-2612-0025")).toBe(true);
  expect(re("2612-0025")!.test("RO-S2612-0025")).toBe(true);
  expect(re("0037")!.test("ES-2612-0037")).toBe(true);
  expect(re("0037")!.test("ES-2612-0137")).toBe(false);
  expect(re("ES-37")!.test("ES-2611-0037")).toBe(true);
  expect(re("RO-S2611-0005")!.test("RO-S2611-0005")).toBe(true);
  expect(re("ro-s2611-5")!.test("RO-S2611-0005")).toBe(true);
  // 너무 짧거나 전표가 아닌 말
  expect(docNoPattern("37")).toBeNull();
  expect(docNoPattern("견적")).toBeNull();
  expect(docNoPattern("XY-2612-0001")).toBeNull();
  expect(docNoPattern("12가3456")).toBeNull();
  expect(re("S2611-0005")!.test("RO-S2611-0005")).toBe(true);
});

it("수리 건·상담 번호를 전체·일부로 찾고, 권한 없는 사람에게는 상담이 안 보인다", async () => {
  const c = await createConsultation(db, ids.advisor, { ...base, newCustomer: { name: "김고객", phone: "010-1111-2222" }, consent, newVehicle: { plateNo: "12가3456", model: "차" } }, new Date(Date.UTC(2026, 11, 1)));
  await startRepair(db, ids.advisor, c.id, new Date(Date.UTC(2026, 11, 1, 1)));
  const owner = { id: ids.owner, roles: ["owner" as const] };
  const tech = { id: ids.tech1, roles: ["technician" as const] };

  const full = await docFind(db, "RO-2612-0001", owner);
  expect(full[0].label).toBe("RO-2612-0001");
  expect(full[0].href).toMatch(/^\/repairs\//);
  expect(full[0].sub).toContain("12가3456");

  const part = await docFind(db, "0001", owner);
  expect(part.map((h) => h.label).sort()).toEqual(["CS-2612-0001", "RO-2612-0001"]);
  expect((await docFind(db, "2612-0001", owner)).length).toBe(2);
  expect((await docFind(db, "cs-1", owner))[0].href).toMatch(/^\/consults\//);

  // 기술자: 수리 건은 보이고(차량번호 바로 가기와 같게) 상담은 안 보인다
  expect((await docFind(db, "0001", tech)).map((h) => h.label)).toEqual(["RO-2612-0001"]);
  expect(await docFind(db, "RO-2612-0099", owner)).toEqual([]);
});
