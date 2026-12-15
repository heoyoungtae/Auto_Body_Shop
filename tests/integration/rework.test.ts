// 보증 재작업(대표 2026-12-07): 입고 전 확인에서 고르기 → 수리 건·불만 처리부·0원 견적, RO-2612-0044처럼 1원 줄로 우회한 견적 바로잡기
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { asc, eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { complaint, estimate, nonconformance, estimateLine, notification, portalOrder, repairOrder, roDamage } from "@/db/schema";
import { createBusinessCustomer } from "@/modules/customer/service";
import { importTechbayOrders, techbayLogin, techbayRequestCode } from "@/modules/partner/service";
import { confirmTechbayCheck, techbayCheckView } from "@/modules/partner/techbay-check";
import { startRepair } from "@/modules/repair/service";
import { runTechbayFast } from "@/modules/repair/techbay-fast";
import { getEstimate, reworkEstimate, setLineWarranty, submitEstimate } from "@/modules/repair/estimate";
import { reworkHintOf, reworkTodos, setRework } from "@/modules/repair/rework-store";
import type { Rework } from "@/modules/repair/rework-rules";
import { policySetting } from "@/db/schema";
import { reworkNcFacts, reworkNcSweep } from "@/modules/quality/nc-rework";
import { approvedRepair } from "./flow";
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
const owner = () => ({ id: ids.owner, roles: ["owner" as const] });

function fakeTechbay(memo: string) {
  return (async (url: string) => {
    const u = String(url);
    const json = (body: unknown, headers: Record<string, string> = {}, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
    if (u.endsWith("/phone_number_verifications/request/")) return json({ hash_id: "h1" });
    if (u.endsWith("/login/")) return json({ reconditioning_shop_name: "외관수리" }, { "Set-Cookie": "sessionid=abc; Path=/" });
    if (u.includes("/reconditioning_orders/?")) return json({ results: [{ hash_id: "ord9" }], next: null });
    if (u.includes("/reconditioning_orders/ord9/"))
      return json({
        car: { car_number: "03소8346", model_part_name: "기아 K7", year: 2020, mileage: 50000 },
        groups: [{ type_display: "판금/도색", items: [{ hash_id: "AAA", content: "본넷 - 한판도색" }, { hash_id: "BBB", content: "운전석 앞 도어 - 한판도색" }] }],
        memo,
      });
    return json({}, {}, 404);
  }) as unknown as typeof fetch;
}

describe("보증 재작업", () => {
  it("입고 전 확인에서 '전부 보증'을 고르면 견적 줄이 0원(보증)이 되고 불만 처리부에 접수된다", async () => {
    await db.insert(policySetting).values({ key: "simple.techbay_fast", value: 1, effectiveFrom: "2000-01-02", reason: "시험", changedBy: ids.owner });
    const f = fakeTechbay('"재접수건"');
    await techbayRequestCode(db, advisor(), "010-1234-5678", f);
    await techbayLogin(db, advisor(), "123456", f, now);
    const cid = await createBusinessCustomer(db, ids.advisor, { name: "피알앤디", phone: "", memo: "", bizNo: "220-81-62517", contactName: "김과장", taxEmail: "tax@example.com", payTerm: "next_day", payDay: 10, creditLimitWon: 1_000_000, invoiceMode: "monthly", portal: "techbay", portalUrl: "", portalNote: "" });
    const [made] = await importTechbayOrders(db, advisor(), cid, ["ord9"], f, now);
    const hint = await reworkHintOf(db, made.consultId, now);
    expect(hint?.words).toEqual(["재접수"]);
    await confirmTechbayCheck(db, advisor(), made.consultId, {}, [], now, { mode: "all", priorRoId: "", reason: "", via: "", from: "" });
    const { id: roId } = await startRepair(db, ids.advisor, made.consultId, now);
    const [r] = await db.select().from(repairOrder).where(eq(repairOrder.id, roId));
    const w = r.rework as Rework;
    expect(w.mode).toBe("all");
    expect(w.complaintId).toBeTruthy();
    const [cp] = await db.select().from(complaint).where(eq(complaint.id, w.complaintId!));
    expect(cp.warrantyRoId).toBe(roId);
    expect(cp.channel).toBe("partner");
    // 까닭이 비어 할 일로 남는다
    expect((await reworkTodos(db)).map((x) => x.roId)).toContain(roId);
    const fast = await runTechbayFast(db, advisor(), roId, now);
    expect(fast.estimateId).toBeTruthy();
    const ls = await db.select().from(estimateLine).where(eq(estimateLine.estimateId, fast.estimateId!));
    expect(ls.length).toBeGreaterThan(0);
    expect(ls.every((l) => l.warrantyWon != null && l.laborWon === 0 && l.unitWon === 0)).toBe(true);
    expect(ls.some((l) => (l.warrantyWon ?? 0) > 0)).toBe(true);
    const [e] = await db.select().from(estimate).where(eq(estimate.id, fast.estimateId!));
    expect(e.totalWon).toBe(0);
    // 까닭을 적으면 할 일에서 빠진다
    await setRework(db, advisor(), roId, { mode: "all", priorRoId: "", reason: "운전석 앞도어 색 차이", via: "kakao", from: "김과장" }, now);
    expect((await reworkTodos(db)).map((x) => x.roId)).not.toContain(roId);
  });

  it("1원 한 줄로 우회한 승인 견적을 변경 견적으로 바로잡는다(RO-2612-0044)", async () => {
    const { roId, estimateId } = await approvedRepair(db, ids, now);
    // 직원이 '기타 · 차량 도장 검수 1원'을 넣은 것과 같은 상태
    const [hack] = await db.insert(estimateLine).values({ estimateId, seq: 99, payer: "general", category: "etc", name: "차량 도장 검수", laborWon: 1, approved: true }).returning();
    await setRework(db, owner(), roId, { mode: "all", priorRoId: "", reason: "", via: "", from: "" }, now);
    const r = await reworkEstimate(db, advisor(), roId, [hack.id], now);
    expect(r.id).not.toBe(estimateId);
    const g = await getEstimate(db, r.id);
    expect(g.lines.some((l) => l.name === "차량 도장 검수")).toBe(false);
    expect(g.lines.every((l) => l.warrantyWon != null && l.laborWon === 0 && l.unitWon === 0)).toBe(true);
    const ds = await db.select().from(roDamage).where(eq(roDamage.repairOrderId, roId)).orderBy(asc(roDamage.seq));
    for (const d of ds) expect(g.lines.some((l) => l.damageId === d.id)).toBe(true);
    expect(g.totalWon).toBe(0);
    // 0원이어도 검토 요청이 막히지 않는다(보증 줄)
    await expect(submitEstimate(db, advisor(), r.id, now)).resolves.not.toThrow;
  });

  it("일부 보증: 줄마다 보증·유상을 바꾼다", async () => {
    const { roId } = await approvedRepair(db, ids, now);
    await setRework(db, owner(), roId, { mode: "part", priorRoId: "", reason: "본넷 먼지", via: "phone", from: "" }, now);
    const r = await reworkEstimate(db, advisor(), roId, [], now);
    let g = await getEstimate(db, r.id);
    expect(g.lines.every((l) => l.warrantyWon == null)).toBe(true);
    const l = g.lines.find((x) => x.category !== "part" && x.laborWon > 0)!;
    await setLineWarranty(db, advisor(), r.id, l.id, true, now);
    g = await getEstimate(db, r.id);
    const after = g.lines.find((x) => x.id === l.id)!;
    expect(after).toMatchObject({ laborWon: 0, warrantyWon: l.laborWon });
    await setLineWarranty(db, advisor(), r.id, l.id, false, now);
    g = await getEstimate(db, r.id);
    expect(g.lines.find((x) => x.id === l.id)).toMatchObject({ laborWon: l.laborWon, warrantyWon: null });
  });

  it("재접수 메모 '불량N'·'사유N'(대표 2026-12-10): 불량 줄만 보증, 메모에만 있는 불량 줄 더함, 까닭·흠 종류 자동, 사유에만 있는 부위 알림", async () => {
    await db.insert(policySetting).values({ key: "simple.techbay_fast", value: 1, effectiveFrom: "2000-01-02", reason: "시험", changedBy: ids.owner });
    const memo = "불량1 : 운전석 앞 도어 - 한판도색 불량2 : 조수석 앞 도어 - 한판도색 사유1 : 운 앞 도어, 운 앞 휀다 조수석대비 밝은 도장면 조색작업 필요 12/11 (금) 까지 필히 반납 부탁드립니다.";
    const f = fakeTechbay(memo);
    await techbayRequestCode(db, advisor(), "010-1234-5678", f);
    await techbayLogin(db, advisor(), "123456", f, now);
    const cid = await createBusinessCustomer(db, ids.advisor, { name: "피알앤디", phone: "", memo: "", bizNo: "220-81-62517", contactName: "김과장", taxEmail: "tax@example.com", payTerm: "next_day", payDay: 10, creditLimitWon: 1_000_000, invoiceMode: "monthly", portal: "techbay", portalUrl: "", portalNote: "" });
    const [made] = await importTechbayOrders(db, advisor(), cid, ["ord9"], f, now);
    // 설정 낱말에 없어도 '불량1'·'사유1'로 재접수를 알아본다
    const hint = await reworkHintOf(db, made.consultId, now);
    expect(hint?.words).toEqual(expect.arrayContaining(["불량1", "사유1"]));
    // 요1 본넷, 요2 운전석 앞 도어(불량1), 요3 메모에만 있던 불량2
    const view = await techbayCheckView(db, made.consultId);
    expect(view!.items.map((x) => x.bad ?? null)).toEqual([null, 1, 2]);
    expect(view!.items[2]).toMatchObject({ content: "조수석 앞 도어 - 한판도색", fromMemo: true });
    await confirmTechbayCheck(db, advisor(), made.consultId, {}, [], now, { mode: "part", priorRoId: "", reason: "", via: "", from: "" });
    const [o] = await db.select().from(portalOrder).where(eq(portalOrder.consultationId, made.consultId));
    const ck = o.checked as unknown as { lines: { no: number; bad?: number; fromMemo?: boolean }[]; rework: { badReqs: number[]; defectGuess: string } };
    expect(ck.rework.badReqs).toEqual([2, 3]);
    expect(ck.rework.defectGuess).toBe("색 차이");
    expect(ck.lines.find((l) => l.no === 3)).toMatchObject({ bad: 2, fromMemo: true });
    // 사유에만 있는 부위(운전석 앞 펜더) → 공장장 알림
    const ns = await db.select().from(notification).where(eq(notification.dedupeKey, `rework-extra-${made.consultId}`));
    expect(ns.length).toBeGreaterThan(0);
    expect(ns[0].title).toContain("앞펜더");
    const { id: roId } = await startRepair(db, ids.advisor, made.consultId, now);
    const [r] = await db.select().from(repairOrder).where(eq(repairOrder.id, roId));
    const w = r.rework as Rework;
    expect(w).toMatchObject({ mode: "part", via: "app", badReqs: [2, 3], defectGuess: "색 차이" });
    expect(w.reason).toMatch(/^사유1: 운 앞 도어/);
    // 까닭을 메모에서 채웠으니 할 일에 남지 않는다
    expect((await reworkTodos(db)).map((x) => x.roId)).not.toContain(roId);
    const fast = await runTechbayFast(db, advisor(), roId, now);
    const ls = await db.select().from(estimateLine).where(eq(estimateLine.estimateId, fast.estimateId!));
    const ds = await db.select().from(roDamage).where(eq(roDamage.repairOrderId, roId));
    const reqOf = new Map(ds.map((d) => [d.id, d.reqNos]));
    const byReq = (n: number) => ls.filter((l) => l.damageId && reqOf.get(l.damageId)?.includes(n));
    expect(byReq(1).length).toBeGreaterThan(0);
    expect(byReq(1).every((l) => l.warrantyWon == null)).toBe(true);
    for (const n of [2, 3]) {
      expect(byReq(n).length).toBeGreaterThan(0);
      expect(byReq(n).every((l) => l.warrantyWon != null && l.laborWon === 0)).toBe(true);
    }
  });

  it("재접수 불량이면 부적합 대책 보고서(F-Q-10)를 한 장 만들고 메모 원문만 채운다, 소급은 겹치지 않는다(대표 2026-12-15)", async () => {
    const memo = "불량1 : 조수석 뒤 도어 - 판금 사유1 : 조 뒤 휀다 오렌지필, 마스킹 비닐 자국 있음";
    const f = fakeTechbay(memo);
    await techbayRequestCode(db, advisor(), "010-1234-5678", f);
    await techbayLogin(db, advisor(), "123456", f, now);
    const cid = await createBusinessCustomer(db, ids.advisor, { name: "피알앤디", phone: "", memo: "", bizNo: "220-81-62517", contactName: "김과장", taxEmail: "tax@example.com", payTerm: "next_day", payDay: 10, creditLimitWon: 1_000_000, invoiceMode: "monthly", portal: "techbay", portalUrl: "", portalNote: "" });
    const [made] = await importTechbayOrders(db, advisor(), cid, ["ord9"], f, now);
    await confirmTechbayCheck(db, advisor(), made.consultId, {}, [], now, { mode: "part", priorRoId: "", reason: "", via: "", from: "" });
    const { id: roId } = await startRepair(db, ids.advisor, made.consultId, now);
    const ncs = await db.select().from(nonconformance).where(eq(nonconformance.refId, roId));
    expect(ncs.length).toBe(1);
    const n = ncs[0];
    expect(n.source).toBe("rework");
    expect(n.content).toContain("불량1: 조수석 뒤 도어 - 판금");
    expect(n.content).toContain("사유1: 조 뒤 휀다 오렌지필");
    expect(n.content).toContain("지난 수리 건: 아직 안 고름");
    // 원인·시정 조치는 사람이 적는다
    expect(n.whys).toEqual([]);
    expect(n.rootCause).toBeNull();
    expect(n.corrective).toBeNull();
    // 같은 재접수 불만 처리부와 이어져 판정 때 또 만들지 않는다
    const [r] = await db.select().from(repairOrder).where(eq(repairOrder.id, roId));
    const [cp] = await db.select().from(complaint).where(eq(complaint.id, (r.rework as Rework).complaintId!));
    expect(cp.ncId).toBe(n.id);
    // 소급은 이미 있는 건을 건너뛴다
    expect((await reworkNcSweep(db, now)).made).toBe(0);
    expect((await db.select().from(nonconformance).where(eq(nonconformance.refId, roId))).length).toBe(1);
    const facts = await reworkNcFacts(db, roId);
    expect(facts!.memo.bad[0].text).toBe("조수석 뒤 도어 - 판금");
    expect(facts!.prior).toBeNull();
    expect(facts!.work).toEqual([]);
  });

  it("지난 건 소급: 보증 재작업 수리 건에 보고서가 없으면 만든다", async () => {
    const { roId } = await approvedRepair(db, ids, now);
    await db.update(repairOrder).set({ rework: { mode: "all", priorRoId: null, priorDocNo: null, reason: "본넷 먼지", via: "phone", from: null, at: now.toISOString(), by: ids.owner } }).where(eq(repairOrder.id, roId));
    const r1 = await reworkNcSweep(db, now);
    expect(r1.made).toBe(1);
    const [n] = await db.select().from(nonconformance).where(eq(nonconformance.refId, roId));
    expect(n.content).toContain("재접수 까닭(들은 내용): 본넷 먼지");
    expect((await reworkNcSweep(db, now)).made).toBe(0);
  });
});
