// 요청 항목 번호 사슬(대표 2026-12-06): 요청 번호 저장·작업항목 번호·진행표·관제 짝짓기·지난 건 소급
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { asc, eq, sql } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { estimateLine, policySetting, portalOrder, roDamage, rscLog, workOrder, workStep } from "@/db/schema";
import { createBusinessCustomer } from "@/modules/customer/service";
import { importTechbayOrders, techbayLogin, techbayRequestCode } from "@/modules/partner/service";
import { confirmTechbayCheck } from "@/modules/partner/techbay-check";
import type { CheckedLine } from "@/modules/partner/techbay-items";
import { fillEmptyCells, pairRscItems } from "@/modules/partner/rsc-pair";
import { rscReqLines, rscTagsOf } from "@/modules/repair/rsc-part-tags";
import { itemLinkOf } from "@/modules/repair/item-link-store";
import { removeDamage, startRepair, techbayGapsOf } from "@/modules/repair/service";
import { runTechbayFast } from "@/modules/repair/techbay-fast";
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
const now = new Date("2026-11-10T01:00:00Z");
const advisor = () => ({ id: ids.advisor, roles: ["advisor" as const] });

function fakeTechbay() {
  return (async (url: string) => {
    const u = String(url);
    const json = (body: unknown, headers: Record<string, string> = {}, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
    if (u.endsWith("/phone_number_verifications/request/")) return json({ hash_id: "h1" });
    if (u.endsWith("/login/")) return json({ reconditioning_shop_name: "외관수리" }, { "Set-Cookie": "sessionid=abc; Path=/" });
    if (u.includes("/reconditioning_orders/?")) return json({ results: [{ hash_id: "ord3" }], next: null });
    if (u.includes("/reconditioning_orders/ord3/"))
      return json({
        car: { car_number: "26허7952", model_part_name: "현대 싼타페 (MX5) (23년~현재)", year: 2024, mileage: 9000 },
        groups: [{ type_display: "판금/도색", items: [{ hash_id: "AAA", content: "조 앞 범퍼 측면 긁힘 - 부분도색" }, { hash_id: "BBB", content: "운 뒤 도어 찍힘 - 판금" }] }],
        memo: "",
      });
    return json({}, {}, 404);
  }) as unknown as typeof fetch;
}

async function techbayRo(fast = false) {
  if (fast) await db.insert(policySetting).values({ key: "simple.techbay_fast", value: 1, effectiveFrom: "2000-01-02", reason: "시험", changedBy: ids.owner });
  const f = fakeTechbay();
  await techbayRequestCode(db, advisor(), "010-1234-5678", f);
  await techbayLogin(db, advisor(), "123456", f, now);
  const cid = await createBusinessCustomer(db, ids.advisor, { name: "피알앤디", phone: "", memo: "", bizNo: "220-81-62517", contactName: "김과장", taxEmail: "tax@example.com", payTerm: "next_day", payDay: 10, creditLimitWon: 1_000_000, invoiceMode: "monthly", portal: "techbay", portalUrl: "", portalNote: "" });
  const [made] = await importTechbayOrders(db, advisor(), cid, ["ord3"], f, now);
  await confirmTechbayCheck(db, advisor(), made.consultId, {}, [], now);
  const { id } = await startRepair(db, ids.advisor, made.consultId, now);
  return { roId: id, consultId: made.consultId };
}

describe("요청 항목 번호 사슬", () => {
  it("요청 번호·상품화 번호를 저장하고 작업항목 번호를 매긴다", async () => {
    const { roId, consultId } = await techbayRo(true);
    const [po] = await db.select().from(portalOrder).where(eq(portalOrder.consultationId, consultId));
    const lines = (po.checked as { lines: CheckedLine[] }).lines;
    expect(lines.map((l) => l.ext)).toEqual(["AAA", "BBB"]);
    expect((po.payload as { items: { hashId?: string }[] }).items.map((i) => i.hashId)).toEqual(["AAA", "BBB"]);
    const r = await runTechbayFast(db, advisor(), roId, now);
    expect(r.done).toBe(true);
    const ds = await db.select().from(roDamage).where(eq(roDamage.repairOrderId, roId)).orderBy(asc(roDamage.seq));
    // 번호는 부위 차례(앞 → 뒤), 요청 번호는 칸에
    expect(ds.map((d) => d.reqNos)).toEqual([[1], [2]]);
    const ls = await db.select().from(estimateLine).where(eq(estimateLine.estimateId, r.estimateId!)).orderBy(asc(estimateLine.seq));
    expect(ls.every((l) => l.subNo != null)).toBe(true);
    // 같은 부위 번호 안에서 1부터 이어진다
    for (const d of ds) {
      const subs = ls.filter((l) => l.damageId === d.id).map((l) => l.subNo);
      expect(subs).toEqual(subs.map((_, i) => i + 1));
    }
    const link = await itemLinkOf(db, roId);
    expect(link.rows.map((x) => x.key)).toEqual(["요1", "요2"]);
    expect(link.rows[0].ext).toBe("AAA");
    expect(link.rows[0].lines[0].no).toMatch(/^①-1$/);
  });

  it("요청에서 온 진단 줄을 지우면 다시 '확인 필요'로 나온다", async () => {
    const { roId } = await techbayRo(true);
    await runTechbayFast(db, advisor(), roId, now);
    const [d] = await db.select().from(roDamage).where(eq(roDamage.repairOrderId, roId)).orderBy(asc(roDamage.seq));
    expect(await techbayGapsOf(db, roId)).toEqual([]);
    // 진단 단계로
    await db.execute(sql`update repair_order set status = 'checked' where id = ${roId}`);
    await removeDamage(db, { id: ids.owner, roles: ["owner"] }, roId, d.id);
    const gaps = await techbayGapsOf(db, roId);
    expect(gaps.map((g) => g.no)).toEqual(d.reqNos);
  });

  it("관제 요청 항목과 글로 짝짓고 저장한다", async () => {
    const { roId, consultId } = await techbayRo();
    const d = { id: 1, plate: "26허7952", status: "", createdAt: null, tasks: [], events: [], moves: [], orderItems: [{ id: "2188051", content: "운 뒤 도어 찍힘 - 판금" }, { id: "2188039", content: "조 앞 범퍼 측면 긁힘 - 부분도색" }], partItems: {} };
    const m = await pairRscItems(db, roId, d);
    expect(Object.fromEntries(m)).toEqual({ "2188039": 1, "2188051": 2 });
    const [po] = await db.select().from(portalOrder).where(eq(portalOrder.consultationId, consultId));
    expect((po.checked as { lines: CheckedLine[] }).lines.map((l) => l.rsc)).toEqual(["2188039", "2188051"]);
    const link = await itemLinkOf(db, roId);
    expect(link.issues.filter((i) => i.key.startsWith("관제"))).toEqual([]);
  });

  it("관제 파츠별 맡은 요청을 남겨 같은 이름 파츠 줄에 요청 글을 붙인다(10라0363)", async () => {
    const { roId, consultId } = await techbayRo();
    const d = { id: 1, plate: "26허7952", status: "", createdAt: null, tasks: [], events: [], moves: [], orderItems: [{ id: "2188051", content: "운 뒤 도어 찍힘 - 판금" }, { id: "2188039", content: "조 앞 범퍼 측면 긁힘(도색) - 부분도색" }], partItems: { 27838: ["2188039"], 27842: ["2188051"] } };
    await pairRscItems(db, roId, d);
    const [po] = await db.select().from(portalOrder).where(eq(portalOrder.consultationId, consultId));
    const p = po.payload as { rscPartItems?: Record<string, string[]>; rscItems?: unknown[] };
    expect(p.rscPartItems).toEqual({ "27838": ["2188039"], "27842": ["2188051"] });
    expect(p.rscItems).toHaveLength(2);
    const tags = rscTagsOf(p as never);
    expect(tags.get(27838)).toBe("조 앞 범퍼 측면 긁힘");
    expect(tags.get(27842)).toBe("운 뒤 도어 찍힘");
  });

  it("관제 파츠 이름이 우리와 다른 칸('차량전체')도 요청 짝으로 견적 줄을 채운다", async () => {
    const { roId } = await techbayRo(true);
    const r = await runTechbayFast(db, advisor(), roId, now);
    const ls = await db.select().from(estimateLine).where(eq(estimateLine.estimateId, r.estimateId!));
    await db.update(estimateLine).set({ approved: true }).where(eq(estimateLine.estimateId, r.estimateId!));
    const [wo] = await db.insert(workOrder).values({ docNo: "WO-T-1", repairOrderId: roId, estimateId: r.estimateId!, mode: "parts" }).returning();
    await db.insert(workStep).values([
      { workOrderId: wo.id, seq: 1, process: "putty", part: "차량전체", lineIds: [], rscTaskId: 501 },
      { workOrderId: wo.id, seq: 2, process: "paint", part: "차량전체", lineIds: [], rscTaskId: 502 },
    ]);
    const d = {
      id: 1, plate: "26허7952", status: "", createdAt: null, events: [], moves: [],
      tasks: [501, 502].map((id) => ({ id, partId: 77, partName: "차량전체", name: "샌딩", status: "대기", startedAt: null, workStartedAt: null, completedAt: null, room: null })),
      orderItems: [{ id: "2187891", content: "운 뒤 도어 찍힘 - 판금" }], partItems: { 77: ["2187891"] },
    };
    const m = await pairRscItems(db, roId, d);
    const filled = await fillEmptyCells(db, wo.id, roId, d, m);
    expect(filled).toHaveLength(2);
    const [dm2] = await db.select().from(roDamage).where(eq(roDamage.repairOrderId, roId)).orderBy(asc(roDamage.seq)).offset(1);
    expect(dm2.reqNos).toEqual([2]);
    const want = ls.filter((l) => l.damageId === dm2.id).map((l) => l.id).sort();
    expect([...filled[0].lineIds].sort()).toEqual(want);
    const link = await itemLinkOf(db, roId);
    expect(link.rows.find((x) => x.key === "요2")!.cells).toHaveLength(2);
  });

  it("관제 칸이 맡은 요청의 견적 줄(전수 점검 같은 요청 판정): 요청 맡은 파츠만, 따라온 파츠는 없음", async () => {
    const { roId } = await techbayRo(true);
    const r = await runTechbayFast(db, advisor(), roId, now);
    await db.update(estimateLine).set({ approved: true }).where(eq(estimateLine.estimateId, r.estimateId!));
    const ls = await db.select().from(estimateLine).where(eq(estimateLine.estimateId, r.estimateId!));
    const [wo] = await db.insert(workOrder).values({ docNo: "WO-T-3", repairOrderId: roId, estimateId: r.estimateId!, mode: "parts" }).returning();
    const d = {
      id: 1, plate: "26허7952", status: "", createdAt: null, events: [], moves: [], tasks: [],
      orderItems: [{ id: "2187891", content: "운 뒤 도어 찍힘 - 판금" }], partItems: { 77: ["2187891"] },
    };
    await pairRscItems(db, roId, d);
    const at = new Date("2026-11-10T02:00:00Z");
    await db.insert(rscLog).values([
      { kind: "task", rscId: 1, rscVehicleId: 1, plate: "26허7952", repairOrderId: roId, partId: 77, partName: "기타 부품", rscTaskId: 801, task: "샌딩", event: "started", at },
      { kind: "task", rscId: 2, rscVehicleId: 1, plate: "26허7952", repairOrderId: roId, partId: 78, partName: "차체", rscTaskId: 802, task: "탈착", event: "started", at },
    ]);
    const m = await rscReqLines(db, [{ rscTaskId: 801, wo: wo.id }, { rscTaskId: 802, wo: wo.id }], [{ id: wo.id, ro: roId }]);
    const [, dm2] = await db.select().from(roDamage).where(eq(roDamage.repairOrderId, roId)).orderBy(asc(roDamage.seq));
    expect([...(m.get(801) ?? [])].sort()).toEqual(ls.filter((l) => l.damageId === dm2.id).map((l) => l.id).sort());
    expect(m.has(802)).toBe(false);
  });

  it("어느 칸에도 없는 줄은 그 요청을 맡은 관제 파츠 칸에 더한다(03소8346 도어)", async () => {
    const { roId } = await techbayRo(true);
    const r = await runTechbayFast(db, advisor(), roId, now);
    await db.update(estimateLine).set({ approved: true }).where(eq(estimateLine.estimateId, r.estimateId!));
    const ls = await db.select().from(estimateLine).where(eq(estimateLine.estimateId, r.estimateId!));
    const ds = await db.select().from(roDamage).where(eq(roDamage.repairOrderId, roId)).orderBy(asc(roDamage.seq));
    const first = ls.filter((l) => l.damageId === ds[0].id).map((l) => l.id);
    const second = ls.filter((l) => l.damageId === ds[1].id).map((l) => l.id);
    expect(second.length).toBeGreaterThan(0);
    const [wo] = await db.insert(workOrder).values({ docNo: "WO-T-2", repairOrderId: roId, estimateId: r.estimateId!, mode: "parts" }).returning();
    // 차체 칸은 요1 줄만 가짐, 요2 줄은 지워진 '도어캐치' 칸에 있었다가 갈 곳이 없어짐
    await db.insert(workStep).values([
      { workOrderId: wo.id, seq: 1, process: "putty", part: "차체", lineIds: first, rscTaskId: 601 },
      { workOrderId: wo.id, seq: 2, process: "paint", part: "차체", lineIds: first, rscTaskId: 602 },
    ]);
    const d = {
      id: 1, plate: "26허7952", status: "", createdAt: null, events: [], moves: [],
      tasks: [601, 602].map((id) => ({ id, partId: 88, partName: "차체", name: "샌딩", status: "대기", startedAt: null, workStartedAt: null, completedAt: null, room: null })),
      orderItems: [{ id: "1", content: "조 앞 범퍼 측면 긁힘 - 부분도색" }, { id: "2", content: "운 뒤 도어 찍힘 - 판금" }], partItems: { 88: ["1", "2"] },
    };
    const m = await pairRscItems(db, roId, d);
    const filled = await fillEmptyCells(db, wo.id, roId, d, m);
    expect(filled).toHaveLength(2);
    for (const f of filled) expect([...f.lineIds].sort()).toEqual([...first, ...second].sort());
    const link = await itemLinkOf(db, roId);
    expect(link.issues.filter((i) => i.at === "work")).toEqual([]);
    // 다시 읽어도 그대로
    expect(await fillEmptyCells(db, wo.id, roId, d, m)).toHaveLength(0);
  });

  it("요청 없는 관제 차체 칸은 탈부착 줄에, 요청 줄은 그 요청을 맡은 파츠 칸에만(328우8575·233어8100)", async () => {
    const { roId } = await techbayRo(true);
    const r = await runTechbayFast(db, advisor(), roId, now);
    await db.update(estimateLine).set({ approved: true }).where(eq(estimateLine.estimateId, r.estimateId!));
    const ls = await db.select().from(estimateLine).where(eq(estimateLine.estimateId, r.estimateId!));
    const ds = await db.select().from(roDamage).where(eq(roDamage.repairOrderId, roId)).orderBy(asc(roDamage.seq));
    const first = ls.filter((l) => l.damageId === ds[0].id).map((l) => l.id);
    const second = ls.filter((l) => l.damageId === ds[1].id).map((l) => l.id);
    await db.update(estimateLine).set({ category: "detach" }).where(eq(estimateLine.id, first[0]));
    const [wo] = await db.insert(workOrder).values({ docNo: "WO-T-3", repairOrderId: roId, estimateId: r.estimateId!, mode: "parts" }).returning();
    const [, body, wide] = await db.insert(workStep).values([
      { workOrderId: wo.id, seq: 1, process: "paint", part: "앞범퍼", lineIds: first, rscTaskId: 701 },
      { workOrderId: wo.id, seq: 2, process: "detach", part: "차체", lineIds: [], rscTaskId: 702 },
      { workOrderId: wo.id, seq: 3, process: "paint", part: "기타 부품", lineIds: [...second, ...first], rscTaskId: 703 },
    ]).returning();
    const task = (id: number, partId: number, partName: string) => ({ id, partId, partName, name: "샌딩", status: "대기", startedAt: null, workStartedAt: null, completedAt: null, room: null });
    const d = {
      id: 1, plate: "26허7952", status: "", createdAt: null, events: [], moves: [],
      tasks: [task(701, 91, "앞범퍼"), task(702, 92, "차체"), task(703, 93, "기타 부품")],
      orderItems: [{ id: "1", content: "조 앞 범퍼 측면 긁힘 - 부분도색" }, { id: "2", content: "운 뒤 도어 찍힘 - 판금" }],
      partItems: { 91: ["1"], 93: ["2"] },
    };
    const m = await pairRscItems(db, roId, d);
    await fillEmptyCells(db, wo.id, roId, d, m);
    const after = new Map((await db.select().from(workStep).where(eq(workStep.workOrderId, wo.id))).map((x) => [x.id, x.lineIds]));
    // 뒷도어 판금 → 캐치/트림 세트 줄(대표 2026-12-16)도 탈부착 줄이라 차체 탈부착 칸이 함께 따른다
    const sets = ls.filter((l) => l.laborCode?.startsWith("SET-")).map((l) => l.id);
    expect(sets).toHaveLength(1);
    expect([...after.get(body.id)!].sort()).toEqual([first[0], ...sets].sort());
    expect([...after.get(wide.id)!].sort()).toEqual([...second].sort());
    expect(await fillEmptyCells(db, wo.id, roId, d, m)).toHaveLength(0);
  });

  it("견적 한 줄은 한 파츠: 도어캐치마다 도어 한 짝, 범퍼는 제 줄만, 끝난 차는 그대로(대표 2026-12-25)", async () => {
    const { roId } = await techbayRo(true);
    const r = await runTechbayFast(db, advisor(), roId, now);
    const ds = await db.select().from(roDamage).where(eq(roDamage.repairOrderId, roId)).orderBy(asc(roDamage.seq));
    await db.update(roDamage).set({ part: "l_f_door" }).where(eq(roDamage.id, ds[0].id));
    await db.update(roDamage).set({ part: "l_r_door" }).where(eq(roDamage.id, ds[1].id));
    await db.delete(estimateLine).where(eq(estimateLine.estimateId, r.estimateId!));
    const line = (seq: number, damageId: string, name: string) => ({ estimateId: r.estimateId!, seq, category: "detach", name, damageId, approved: true });
    const ls = await db.insert(estimateLine).values([line(1, ds[0].id, "운전석 앞도어 캐치/트림 탈부착"), line(2, ds[1].id, "운전석 뒷도어 캐치/트림 탈부착"), line(3, ds[0].id, "앞범퍼 측면 클래딩 탈부착"), line(4, ds[0].id, "앞범퍼 탈부착")]).returning();
    const [front, rear, clad, bumper] = ls.map((l) => l.id);
    const [wo] = await db.insert(workOrder).values({ docNo: "WO-T-9", repairOrderId: roId, estimateId: r.estimateId!, mode: "parts" }).returning();
    const cells = await db.insert(workStep).values([
      { workOrderId: wo.id, seq: 1, process: "detach", part: "기타 부품", lineIds: [front, rear, clad], rscTaskId: 901 },
      { workOrderId: wo.id, seq: 2, process: "detach", part: "도어캐치", lineIds: [], rscTaskId: 902 },
      { workOrderId: wo.id, seq: 3, process: "detach", part: "도어캐치", lineIds: [], rscTaskId: 903 },
      { workOrderId: wo.id, seq: 4, process: "detach", part: "앞범퍼", lineIds: [clad, bumper], rscTaskId: 904 },
    ]).returning();
    const task = (id: number, partId: number, partName: string) => ({ id, partId, partName, name: "탈거", status: "대기", startedAt: null, workStartedAt: null, completedAt: null, room: null });
    const d = {
      id: 1, plate: "26허7952", status: "", createdAt: null, events: [], moves: [],
      tasks: [task(901, 1, "차체"), task(902, 2, "도어캐치"), task(903, 3, "도어캐치"), task(904, 4, "앞범퍼")],
      orderItems: [{ id: "1", content: "조 앞 범퍼 측면 긁힘 - 부분도색" }, { id: "2", content: "운 뒤 도어 찍힘 - 판금" }], partItems: { 1: ["1", "2"] },
    };
    const m = await pairRscItems(db, roId, d);
    const at = async (i: number) => (await db.select().from(workStep).where(eq(workStep.id, cells[i].id)))[0].lineIds;
    // 끝난 차는 이미 붙은 줄을 빼지 않는다
    await db.update(workOrder).set({ status: "done", completedAt: now }).where(eq(workOrder.id, wo.id));
    await fillEmptyCells(db, wo.id, roId, d, m);
    expect(await at(3)).toEqual([clad, bumper]);
    await db.update(workOrder).set({ status: "working", completedAt: null }).where(eq(workOrder.id, wo.id));
    // 도어 줄을 다른 파츠(기타 부품)가 맡고 있으면 도어캐치는 비워 둔다
    await db.update(workStep).set({ lineIds: [] }).where(eq(workStep.id, cells[1].id));
    await fillEmptyCells(db, wo.id, roId, d, m);
    expect([await at(1), await at(2), await at(3)]).toEqual([[], [], [bumper]]);
    // 차체가 맡고 있으면(보통) 도어캐치마다 도어 한 짝
    await db.update(workStep).set({ part: "차체" }).where(eq(workStep.id, cells[0].id));
    await fillEmptyCells(db, wo.id, roId, d, m);
    expect([await at(1), await at(2)]).toEqual([[front], [rear]]);
    // 다시 읽어도 그대로, 뒤바뀌어 있던 짝도 지킨다
    await db.update(workStep).set({ lineIds: [rear] }).where(eq(workStep.id, cells[1].id));
    await db.update(workStep).set({ lineIds: [front] }).where(eq(workStep.id, cells[2].id));
    expect(await fillEmptyCells(db, wo.id, roId, d, m)).toHaveLength(0);
  });

  it("지난 건 소급: 메모 글의 요청 번호와 작업항목 번호", async () => {
    const { roId } = await techbayRo(true);
    await runTechbayFast(db, advisor(), roId, now);
    await db.execute(sql`update estimate_line set sub_no = null`);
    await db.execute(sql`update ro_damage set req_nos = '[]'::jsonb where repair_order_id = ${roId}`);
    const file = readFileSync("src/db/migrations/0106_item_link.sql", "utf8");
    const backfill = file.split("--> statement-breakpoint").slice(3);
    for (const s of backfill) await db.execute(sql.raw(s));
    const ds = await db.select().from(roDamage).where(eq(roDamage.repairOrderId, roId)).orderBy(asc(roDamage.seq));
    expect(ds.flatMap((d) => d.reqNos).sort()).toEqual([1, 2]);
    const ls = await db.select().from(estimateLine);
    expect(ls.length).toBeGreaterThan(0);
    expect(ls.every((l) => (l.subNo ?? 0) > 0)).toBe(true);
  });
});
