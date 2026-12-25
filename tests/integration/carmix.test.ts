// 27. 차종·부위 분석(대표 2026-12-05): 정비명세서 발급 건을 차형·모델·국산/수입 × 부위·처리 방법·부품·시간으로
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { repairOrder, repairStatement, roDamage, vehicle } from "@/db/schema";
import { customPeriod } from "@/modules/report/period";
import { runReport } from "@/modules/report/run";
import { seedShop, testDb } from "./db";
import { approvedRepair } from "./flow";

beforeAll(() => {
  process.env.STORAGE_DIR = mkdtempSync(join(tmpdir(), "abs-files-"));
});
const at = (d: string) => new Date(`${d}T01:00:00Z`);

describe("차종·부위 분석", () => {
  it("차형·국산/수입별로 나누고 부위·그림 값이 맞다", async () => {
    const db = await testDb();
    const ids = await seedShop(db);
    const { roId, estimateId } = await approvedRepair(db, ids, at("2026-11-05"));
    const [ro] = await db.select().from(repairOrder).where(eq(repairOrder.id, roId));
    await db.update(vehicle).set({ bodyType: "suv", maker: "현대", model: "싼타페", origin: "dom" }).where(eq(vehicle.id, ro.vehicleId));
    await db.insert(repairStatement).values({ docNo: "IV-2611-0001", repairOrderId: roId, estimateId, partsWon: 100_000, laborWon: 200_000, vatWon: 30_000, totalWon: 330_000, issuedOn: "2026-11-10", payMethod: "card", deliveredAt: at("2026-11-10") });
    const dmg = await db.select().from(roDamage).where(eq(roDamage.repairOrderId, roId));
    const r = await runReport(db, { id: ids.owner, roles: ["owner"] }, "carmix", customPeriod("2026-11-01", "2026-11-30"), "prev", at("2026-11-30"));
    const k = Object.fromEntries(r.body.kpis.map((x) => [x.key, x.value]));
    expect(k.n).toBe(1);
    expect(k.total).toBe(330_000);
    expect(k.imp).toBe(0);
    const body = r.body.tables.find((t) => t.key === "body")!;
    expect(body.rows[0].cells.slice(0, 3)).toEqual(["SUV(싼타페 TM 전기형)", 1, 100]);
    const model = r.body.tables.find((t) => t.key === "model")!;
    expect(model.rows[0].cells.slice(0, 4)).toEqual(["현대", "싼타페", "SUV(싼타페 TM 전기형)", "국산"]);
    const part = r.body.tables.find((t) => t.key === "part")!;
    expect(part.rows.reduce((a, x) => a + (x.cells[1] as number), 0)).toBe(dmg.length);
    const heat = r.body.charts!.find((c) => c.key === "bodyParts")!;
    expect(heat.cols).toEqual(["SUV(싼타페 TM 전기형)"]);
    expect(heat.grid!.reduce((a, r) => a + r[0], 0)).toBe(dmg.length);
    // 입고 건 기준: 아직 출고 전인 차도 승인 견적 금액으로 센다
    const two = await approvedRepair(db, ids, at("2026-11-12"));
    const owner = { id: ids.owner, roles: ["owner" as const] };
    const out = await runReport(db, owner, "carmix", customPeriod("2026-11-01", "2026-11-30"), "prev", at("2026-11-30"));
    expect(out.body.kpis.find((x) => x.key === "n")!.value).toBe(1);
    expect(out.body.views!.value).toBe("out");
    const inn = await runReport(db, owner, "carmix", customPeriod("2026-11-01", "2026-11-30"), "prev", at("2026-11-30"), { b: "in" });
    expect(inn.body.views!.value).toBe("in");
    expect(inn.body.kpis.find((x) => x.key === "n")!.value).toBe(2);
    expect(inn.body.views!.note).toMatch(/1건은 아직 작업 중/);
    expect(two.roId).toBeTruthy();
    // 기간 밖이면 없음
    const empty = await runReport(db, { id: ids.owner, roles: ["owner"] }, "carmix", customPeriod("2026-10-01", "2026-10-31"), "prev", at("2026-11-30"));
    expect(empty.body.tables.find((t) => t.key === "body")!.rows).toHaveLength(0);
  });
});
