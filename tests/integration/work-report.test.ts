// 작업장 결과보고서(대표 2026-12-10): 진단 부위가 항목, 사진 더하기·저장·겹침·빼기
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { eq } from "drizzle-orm";
import { portalOrder, repairOrder, vehicle, workOrder, workReport, workStep } from "@/db/schema";
import { saveTablet } from "@/modules/repair/tablet";
import { addReportMedia, loadWorkReport, removeReportMedia, saveWorkReport, shotStage } from "@/modules/repair/work-report";
import { tabletEstimate } from "@/modules/repair/tablet-estimate";
import { moreToSend } from "@/modules/repair/work-report-send";
import { patchReport, reportMediaDoneTick } from "@/modules/repair/work-report";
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
  it("테크베이 차: 결과 고른 뒤에만 사진·동영상·특이사항, 결과만 저장도 됨, 결과 바꾸기는 자유(대표 2026-12-13)", async () => {
    const { roId } = await approvedRepair(db, ids, now);
    const [ro] = await db.select().from(repairOrder).where(eq(repairOrder.id, roId));
    const [v] = await db.select().from(vehicle).where(eq(vehicle.id, ro.vehicleId));
    await db.insert(portalOrder).values({ customerId: ro.customerId, platform: "techbay", extId: "o1", consultationId: ro.consultationId, plateNo: v.plateNo, checked: { at: now.toISOString(), by: ids.owner, lines: [{ no: 1, text: "조수석 뒤 도어 - 한판도색" }, { no: 2, text: "앞 범퍼 - 교체" }] } });
    const r0 = await loadWorkReport(db, roId);
    expect(r0.techbay).toBe(true);
    expect(r0.needResult).toBe(true);
    const [k1, k2] = r0.items.map((i) => i.key);
    // 결과 없이 사진 막음
    await expect(addReportMedia(db, tech(), ids.tech1, roId, k1, WEBP, now)).rejects.toThrow(/결과/);
    // 창에서 고른(저장 전) 결과와 함께 올리면 사진과 결과가 같이 들어감
    await addReportMedia(db, tech(), ids.tech1, roId, k1, WEBP, null, now, { result: "done" });
    const r1 = await loadWorkReport(db, roId);
    expect(r1.items.find((i) => i.key === k1)).toMatchObject({ result: "done", media: [expect.anything()] });
    // 결과 없이 특이사항 막음
    await expect(saveWorkReport(db, tech(), ids.tech1, roId, [{ key: k2, result: "", memo: "메모", orig: { result: "", memo: "" } }])).rejects.toThrow(/결과/);
    // 결과만 고르고 사진·특이사항 없이 저장됨
    expect((await saveWorkReport(db, tech(), ids.tech1, roId, [{ key: k2, result: "pending", memo: "", orig: { result: "", memo: "" } }])).changed).toBe(1);
    // 결과 바꾸기는 자유. 단 사진·동영상이 있는 항목은 미입력으로 되돌리지 못함(대표 2026-12-16 123나2239)
    await expect(saveWorkReport(db, tech(), ids.tech1, roId, [{ key: k1, result: "", memo: "", orig: { result: "done", memo: "" } }])).rejects.toThrow(/비울 수 없/);
    expect((await saveWorkReport(db, tech(), ids.tech1, roId, [{ key: k1, result: "fail", memo: "", orig: { result: "done", memo: "" } }])).changed).toBe(1);
    expect((await saveWorkReport(db, tech(), ids.tech1, roId, [{ key: k2, result: "", memo: "", orig: { result: "pending", memo: "" } }])).changed).toBe(1);
    // 지난 기록(사진 있는데 결과 빈 항목) 바로잡기: 작업완료로, 한 번만
    await patchReport(db, roId, (row) => ({ items: row.items.map((i) => (i.key === k1 ? { ...i, result: "" } : i)) }));
    expect(await reportMediaDoneTick(db, now)).toBe(1);
    expect((await loadWorkReport(db, roId)).items.map((i) => i.result)).toEqual(["done", ""]);
    expect(await reportMediaDoneTick(db, now)).toBe(0);
    // 설정에서 끄면 예전처럼
    await saveTablet(db, { id: ids.owner, roles: ["owner"] }, { needResult: false });
    await addReportMedia(db, tech(), ids.tech1, roId, k1, WEBP, now);
  });

  it("교환/판금: 진단 값으로 보이고 상품화 앱 값은 따로, 저장하면 우리 값·보낼 차례, 같은 값은 안 바뀜(대표 2026-12-14)", async () => {
    const { roId } = await approvedRepair(db, ids, now);
    const [ro] = await db.select().from(repairOrder).where(eq(repairOrder.id, roId));
    const [v] = await db.select().from(vehicle).where(eq(vehicle.id, ro.vehicleId));
    await db.insert(portalOrder).values({ customerId: ro.customerId, platform: "techbay", extId: "o1", consultationId: ro.consultationId, plateNo: v.plateNo, payload: { live: { report: { acc: [{ part: "hood", repair: "weld" }, { part: "a_pillar_driver", repair: "weld" }] } } }, checked: { at: now.toISOString(), by: ids.owner, lines: [{ no: 1, text: "본넷 - 판금" }] } });
    await saveTablet(db, { id: ids.owner, roles: ["owner"] }, { spSend: true });
    const r0 = await loadWorkReport(db, roId);
    expect(r0.acc).toMatchObject({ from: "suggest", sp: [{ part: "hood", repair: "weld" }] });
    const r1 = await saveWorkReport(db, tech(), ids.tech1, roId, [], now, [{ part: "hood", repair: "exchange" }, { part: "nope", repair: "weld" }]);
    expect(r1.accChanged).toBe(true);
    const [row] = await db.select().from(workReport).where(eq(workReport.repairOrderId, roId));
    expect(row.acc).toEqual([{ part: "hood", repair: "exchange" }]);
    expect(row.spState).toBe("queued");
    expect((await loadWorkReport(db, roId)).acc).toMatchObject({ from: "saved", list: [{ part: "hood", repair: "exchange" }] });
    expect((await saveWorkReport(db, tech(), ids.tech1, roId, [], now, [{ part: "hood", repair: "exchange" }])).accChanged).toBe(false);
  });

  it("찍는 순간 그 차에서 하던 공정을 사진에 붙인다: 올린 사람이 잡은 칸 먼저, 부품 칸은 안 봄, 하는 작업이 없으면 없음(대표 2026-12-13)", async () => {
    const { roId, estimateId } = await approvedRepair(db, ids, now);
    const [wo] = await db.insert(workOrder).values({ docNo: "WO-T-0001", repairOrderId: roId, estimateId, status: "working" }).returning();
    const at = (m: number) => new Date(now.getTime() - m * 60_000);
    expect(await shotStage(db, roId, ids.tech1)).toBeNull();
    await db.insert(workStep).values([
      { workOrderId: wo.id, seq: 1, process: "parts", part: "앞범퍼", startedAt: at(5) },
      { workOrderId: wo.id, seq: 2, process: "putty", part: "앞범퍼", startedAt: at(30), assignee: ids.tech2 },
      { workOrderId: wo.id, seq: 3, process: "detach", part: "뒷범퍼", startedAt: at(60), endedAt: at(40), assignee: ids.tech1 },
    ]);
    // 끝난 칸·부품 칸은 안 보고, 남이 하는 칸
    expect((await shotStage(db, roId, ids.tech1))?.stage).toBe("putty");
    await db.insert(workStep).values({ workOrderId: wo.id, seq: 4, process: "mask", part: "뒷범퍼", startedAt: at(50), assignee: ids.tech1 });
    // 내가 잡은 칸 먼저(마스킹은 도장 칸)
    expect((await shotStage(db, roId, ids.tech1))?.stage).toBe("paint");
    const key = (await loadWorkReport(db, roId)).items[0].key;
    await addReportMedia(db, tech(), ids.tech1, roId, key, WEBP, now);
    const [r] = await db.select().from(workReport).where(eq(workReport.repairOrderId, roId));
    expect(r.items.find((i) => i.key === key)?.media[0]).toMatchObject({ stage: "paint", step: expect.any(String) });
  });

  it("동시에 고쳐도 안 잃음: 모든 쓰기가 판 번호를 올리고, 그사이 쓴 것이 있으면 다시 읽어 다시 함(점검 ⑪·⑫)", async () => {
    const { roId } = await approvedRepair(db, ids, now);
    const key = (await loadWorkReport(db, roId)).items[0].key;
    await addReportMedia(db, tech(), ids.tech1, roId, key, WEBP, now);
    const [a] = await db.select().from(workReport).where(eq(workReport.repairOrderId, roId));
    // 사진 넣기도 판 번호를 올린다(보내는 중이던 차례가 이 사진을 '보냄'으로 묻지 않게)
    await addReportMedia(db, tech2(), ids.tech2, roId, key, WEBP, now);
    const [b] = await db.select().from(workReport).where(eq(workReport.repairOrderId, roId));
    expect(b.version).toBe(a.version + 1);
    expect(b.items.find((i) => i.key === key)?.media).toHaveLength(2);
    // 읽은 뒤 누가 먼저 쓰면 다시 읽어 그 값 위에 고친다
    const done = await patchReport(db, roId, (row) => {
      return { items: row.items.map((i) => (i.key === key ? { ...i, memo: `${i.memo}x` } : i)) };
    });
    expect(done?.version).toBe(b.version + 1);
    // 보낸 뒤 더 보낼 것: 새 사진·바뀐 칸·뺄 번호
    const items = done!.items;
    const sent = new Map(items.map((i) => [i.key, { result: i.result, memo: i.memo }]));
    const all = () => true;
    const withIds = items.map((i) => ({ ...i, media: i.media.map((m, j) => ({ ...m, spId: j + 1 })) }));
    expect(moreToSend(withIds, sent, all)).toBe(false);
    expect(moreToSend(items, sent, all)).toBe(true);
    expect(moreToSend(withIds.map((i) => ({ ...i, memo: "바뀜" })), sent, all)).toBe(true);
    expect(moreToSend(withIds.map((i) => ({ ...i, spDrop: [9] })), sent, all)).toBe(true);
    expect(moreToSend(items, sent, () => false)).toBe(false);
  });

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
