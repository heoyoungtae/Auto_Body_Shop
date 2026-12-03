// 메뉴 찾기 칸 바로 가기: 차가 많은 업체 고객이라도 차량번호가 맞는 수리 건이 먼저·빠짐없이 나온다(2026-12-03)
import { beforeEach, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { createConsultation } from "@/modules/customer/service";
import { quickFind } from "@/modules/customer/quick-find";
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

it("업체 고객의 다른 차 수리 건이 아니라 번호가 맞는 차의 수리 건이 맨 앞에 나온다", async () => {
  const plates = ["28노2557", "17무0127", "80너0301", "113나1373"]; // 맞는 차를 가장 먼저 입고(가장 오래된 수리 건)
  let customerId: string | undefined;
  for (const [i, p] of plates.entries()) {
    const c = await createConsultation(db, ids.advisor, { ...base, ...(customerId ? { customerId } : { newCustomer: { name: "테크베이", phone: "010-2222-3333" }, consent }), newVehicle: { plateNo: p, model: "차" } }, new Date(Date.UTC(2026, 11, 1, i)));
    customerId = c.customerId;
    await startRepair(db, ids.advisor, c.id, new Date(Date.UTC(2026, 11, 1, i, 30)));
  }
  for (const canCustomer of [true, false]) {
    const hits = await quickFind(db, "2557", canCustomer);
    expect(hits[0].label).toContain("28노2557");
    expect(hits.filter((h) => h.sub.startsWith("수리 건")).every((h) => h.label.includes("2557"))).toBe(true);
    if (canCustomer) expect(hits.at(-1)!.sub).toMatch(/고객 · .* · 28노2557, /);
  }
  // 이름으로 찾으면 예전처럼 그 고객의 최근 수리 건
  const byName = await quickFind(db, "테크베이", true);
  expect(byName[0].label).toContain("113나1373");
});
