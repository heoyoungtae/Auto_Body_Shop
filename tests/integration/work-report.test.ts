// 작업장 결과보고서(대표 2026-12-10): 진단 부위가 항목, 사진 더하기·저장·겹침·빼기
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { eq } from "drizzle-orm";
import { repairOrder, workReport } from "@/db/schema";
import { saveTablet } from "@/modules/repair/tablet";
import { addReportMedia, loadWorkReport, removeReportMedia, saveWorkReport } from "@/modules/repair/work-report";
import { tabletEstimate } from "@/modules/repair/tablet-estimate";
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
const now = new Date("2026-11-09T01:00:00Z");
const tech = () => ({ id: ids.tech1, roles: ["technician" as const] });
const tech2 = () => ({ id: ids.tech2, roles: ["technician" as const] });

describe("작업장 결과보고서", () => {
  it("진단 부위가 항목, 사진은 더하기, 바꾼 칸만 저장, 남이 바꾼 칸은 겹침", async () => {
    const { roId } = await approvedRepair(db, ids, now);
    const r0 = await loadWorkReport(db, roId);
    expect(r0.techbay).toBe(false);
    expect(r0.items.length).toBeGreaterThan(0);
    const key = r0.items[0].key;
    await expect(addReportMedia(db, tech(), ids.tech1, roId, key, new Uint8Array([1, 2, 3]), null)).rejects.toThrow(/사진/);
    const m = await addReportMedia(db, tech(), ids.tech1, roId, key, WEBP, now);
    expect(m.kind).toBe("photo");
    const s1 = await saveWorkReport(db, tech(), ids.tech1, roId, [{ key, result: "done", memo: "끝", orig: { result: "", memo: "" } }]);
    expect(s1.changed).toBe(1);
    const s2 = await saveWorkReport(db, tech2(), ids.tech2, roId, [{ key, result: "fail", memo: "", orig: { result: "", memo: "" } }]);
    expect(s2.clash.length).toBe(1);
    const r1 = await loadWorkReport(db, roId);
    expect(r1.items[0]).toMatchObject({ result: "done", memo: "끝" });
    expect(r1.items[0].media).toHaveLength(1);
    await expect(removeReportMedia(db, tech2(), ids.tech2, roId, key, m.path)).rejects.toThrow(/뺄 수 없습니다/);
    await removeReportMedia(db, tech(), ids.tech1, roId, key, m.path);
    expect((await loadWorkReport(db, roId)).items[0].media).toHaveLength(0);
    // 상품화 앱에 보낸 사진을 빼면 그 번호를 남긴다(다음 보내기 때 그쪽에서도 뺌)
    const m2 = await addReportMedia(db, tech(), ids.tech1, roId, key, WEBP, now);
    const [wr] = await db.select().from(workReport).where(eq(workReport.repairOrderId, roId));
    await db.update(workReport).set({ items: wr.items.map((i) => (i.key === key ? { ...i, media: i.media.map((x) => (x.path === m2.path ? { ...x, spId: 77 } : x)) } : i)) }).where(eq(workReport.repairOrderId, roId));
    await removeReportMedia(db, tech(), ids.tech1, roId, key, m2.path);
    const [wr2] = await db.select().from(workReport).where(eq(workReport.repairOrderId, roId));
    expect(wr2.items.find((i) => i.key === key)?.spDrop).toEqual([77]);
    // 설정 '사진 빼기'에 모든 작업자를 체크하면 남이 올린 사진도 뺀다
    const m3 = await addReportMedia(db, tech(), ids.tech1, roId, key, WEBP, now);
    await saveTablet(db, { id: ids.owner, roles: ["owner"] }, { mediaDrop: ["all"] });
    await removeReportMedia(db, tech2(), ids.tech2, roId, key, m3.path);
    // 출고한 차는 고치기·사진 넣기·빼기 모두 막힌다(대표 2026-12-11)
    const m4 = await addReportMedia(db, tech(), ids.tech1, roId, key, WEBP, now);
    await db.update(repairOrder).set({ status: "delivered" }).where(eq(repairOrder.id, roId));
    expect((await loadWorkReport(db, roId)).locked).toMatch(/출고/);
    await expect(removeReportMedia(db, tech(), ids.tech1, roId, key, m4.path)).rejects.toThrow(/출고/);
    await expect(addReportMedia(db, tech(), ids.tech1, roId, key, WEBP, now)).rejects.toThrow(/출고/);
    await expect(saveWorkReport(db, tech(), ids.tech1, roId, [{ key, result: "fail", memo: "", orig: { result: "done", memo: "끝" } }])).rejects.toThrow(/출고/);
    await db.update(repairOrder).set({ status: "working" }).where(eq(repairOrder.id, roId));
    const est = await tabletEstimate(db, roId);
    expect(est.lines.length).toBeGreaterThan(0);
    // 견적서 차례 그대로: 같은 부위 안에서 ①-1, ①-2… 번호 차례(대표 2026-12-11)
    const subOf = (no: string) => Number(no.split("-")[1] ?? 999);
    for (let i = 1; i < est.lines.length; i++) if (est.lines[i].damageId && est.lines[i].damageId === est.lines[i - 1].damageId) expect(subOf(est.lines[i].no)).toBeGreaterThan(subOf(est.lines[i - 1].no));
    expect(est.damages.every((d) => d.sheetWon == null)).toBe(true); // 금액 없음
    expect(JSON.stringify(est.lines)).not.toMatch(/Won/);
  });
});
