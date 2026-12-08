// 간소화 1묶음(대표 2026-12-03): 테크베이 주문 한 번에 견적(simple.techbay_fast)·업체 담당자 승인 기록(simple.partner_approve). 둘 다 처음 꺼짐
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { auditLog, customer, estimate, policySetting, repairOrder } from "@/db/schema";
import { createBusinessCustomer, type BusinessInput } from "@/modules/customer/service";
import { importTechbayOrders, techbayLogin, techbayRequestCode } from "@/modules/partner/service";
import { confirmTechbayCheck } from "@/modules/partner/techbay-check";
import type { PolicyKey } from "@/modules/platform/policy";
import { saveShopInfo } from "@/modules/platform/shop";
import { getEstimate, issueEstimate } from "@/modules/repair/estimate";
import { partnerAwaiting, recordPartnerApproval, recordPartnerApprovals } from "@/modules/repair/estimate-approval";
import { approvalGroups } from "@/modules/repair/estimate-rules";
import { signIntake, startRepair } from "@/modules/repair/service";
import { continueTechbayFast, fastText, runTechbayFast, techbayFastOn } from "@/modules/repair/techbay-fast";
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
const tech = () => ({ id: ids.tech1, roles: ["technician" as const] });
const turnOn = (key: PolicyKey) => db.insert(policySetting).values({ key, value: 1, effectiveFrom: "2000-01-02", reason: "시험: 간소화 켬", changedBy: ids.owner });
const biz = (over: Partial<BusinessInput> = {}): BusinessInput => ({ bizNo: "220-81-62517", contactName: "김과장", taxEmail: "tax@example.com", payTerm: "next_day", payDay: 10, creditLimitWon: 1_000_000, invoiceMode: "monthly", portal: "techbay", portalUrl: "", portalNote: "", ...over });

/** 테크베이 흉내: ord3(조 앞 범퍼 부분도색·조 앞 휀다 가니시 도색·운 뒤 도어 판금) */
function fakeTechbay(mileage = 9000) {
  return (async (url: string) => {
    const u = String(url);
    const json = (body: unknown, headers: Record<string, string> = {}, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
    if (u.endsWith("/phone_number_verifications/request/")) return json({ hash_id: "h1" });
    if (u.endsWith("/login/")) return json({ reconditioning_shop_name: "외관수리" }, { "Set-Cookie": "sessionid=abc; Path=/" });
    if (u.includes("/reconditioning_orders/?")) return json({ results: [{ hash_id: "ord3" }], next: null });
    if (u.includes("/reconditioning_orders/ord3/"))
      return json({ car: { car_number: "26허7952", model_part_name: "현대 싼타페 (MX5) (23년~현재)", year: 2024, mileage, exterior_description: "회색" }, groups: [{ type_display: "판금/도색", items: [{ content: "조 앞 범퍼 측면 긁힘 - 부분도색" }, { content: "조 앞 휀다 가니시 긁힘 다수 - 도색" }, { content: "운 뒤 도어 찍힘 - 판금" }] }], memo: "" });
    return json({}, {}, 404);
  }) as unknown as typeof fetch;
}

/** 테크베이 주문 → 확인 화면 마침 → 입고 시작(입고 점검 중 수리 건) */
async function techbayRo(skip: Record<number, { skip: true }> = {}, mileage = 9000) {
  const f = fakeTechbay(mileage);
  await techbayRequestCode(db, advisor(), "010-1234-5678", f);
  await techbayLogin(db, advisor(), "123456", f, now);
  const cid = await createBusinessCustomer(db, ids.advisor, { name: "피알앤디", phone: "", memo: "", ...biz() });
  const [made] = await importTechbayOrders(db, advisor(), cid, ["ord3"], f, now);
  await confirmTechbayCheck(db, advisor(), made.consultId, skip, [], now);
  const { id } = await startRepair(db, ids.advisor, made.consultId, now);
  return id;
}

describe("테크베이 주문 한 번에 견적", () => {
  it("처음에는 꺼져 있다", async () => {
    expect(await techbayFastOn(db, now)).toBe(false);
  });

  it("입고 점검·진단 확인·견적·내부 검토 생략까지 하고 발급은 사람이 누른다", async () => {
    await turnOn("simple.techbay_fast");
    expect(await techbayFastOn(db, now)).toBe(true);
    const roId = await techbayRo();
    const r = await runTechbayFast(db, advisor(), roId, now);
    expect(r).toMatchObject({ done: true, stop: null });
    expect(fastText(r)).toMatch(/발급/);
    const [ro] = await db.select().from(repairOrder).where(eq(repairOrder.id, roId));
    expect(ro.status).not.toBe("intake");
    expect(ro.mileage).toBe(9000);
    const [e] = await db.select().from(estimate).where(eq(estimate.id, r.estimateId!));
    expect(e.status).toBe("approved"); // 내부 검토 통과 상태, 아직 발급 전
    expect(e.totalWon).toBeGreaterThan(0);
    const acts = (await db.select({ a: auditLog.action }).from(auditLog)).map((x) => x.a);
    expect(acts).toContain("repair.diagnosis_auto");
    expect(acts).toContain("estimate.techbay_fast");
    // 두 번 눌러도 다시 하지 않는다
    expect((await runTechbayFast(db, advisor(), roId, now)).stop).toBe("intake");
  });

  it("진단에 넣지 못한 요청 줄이 있으면 진단 확인에서 멈춘다(입고 점검은 마친 채로)", async () => {
    await turnOn("simple.techbay_fast");
    const roId = await techbayRo({ 2: { skip: true } });
    const r = await runTechbayFast(db, advisor(), roId, now);
    expect(r).toMatchObject({ done: false, stop: "diag", estimateId: null });
    expect(fastText(r)).toMatch(/진단 확인.*2번/);
    const [ro] = await db.select().from(repairOrder).where(eq(repairOrder.id, roId));
    expect(ro.status).not.toBe("intake");
  });

  it("작업자는 견적을 쓰지 못해 견적에서 멈춘다", async () => {
    await turnOn("simple.techbay_fast");
    const roId = await techbayRo();
    const r = await runTechbayFast(db, tech(), roId, now);
    expect(r.stop).toBe("estimate");
  });
});

describe("주행거리를 모를 때(대표 2026-12-08)", () => {
  /** 수리 건 화면 '점검 마치기'와 같게: 지금 값 그대로 주행거리만 넣어 마친다 */
  async function finishIntake(roId: string, mileage: number) {
    const [r] = await db.select().from(repairOrder).where(eq(repairOrder.id, roId));
    await signIntake(db, ids.advisor, roId, { mileage, bodyNotes: r.bodyNotes ?? [], warningLights: "", marks: r.marks, valuables: r.valuables ?? "", valuablesNone: r.valuablesNone, devices: r.devices ?? [], keyCount: r.keyCount, keyTag: r.keyTag ?? r.docNo, coversOn: r.coversOn, parkSpot: "", delivered: r.delivered, driverName: "", intakeNote: "", agreeChecked: r.agreeChecked, agreeMove: r.agreeMove, signerName: "", signaturePng: null, consentNow: false }, now);
  }

  it("확인 화면에서 적은 주행거리로 멈추지 않고 견적까지 간다", async () => {
    await turnOn("simple.techbay_fast");
    const roId = await techbayRo({}, 0);
    const r = await runTechbayFast(db, advisor(), roId, now, { mileage: 45210 });
    expect(r).toMatchObject({ done: true });
    const [ro] = await db.select().from(repairOrder).where(eq(repairOrder.id, roId));
    expect(ro.mileage).toBe(45210);
  });

  it("입고 점검에서 멈춘 건은 '점검 마치기' 뒤 진단 확인·견적까지 이어 간다", async () => {
    await turnOn("simple.techbay_fast");
    const roId = await techbayRo({}, 0);
    const r = await runTechbayFast(db, advisor(), roId, now);
    expect(r.stop).toBe("intake");
    await finishIntake(roId, 45210);
    const c = await continueTechbayFast(db, advisor(), roId, now);
    expect(c).toMatchObject({ done: true });
    expect(fastText(c!, true)).toMatch(/이어서/);
    // 견적이 생긴 뒤에는 다시 하지 않는다
    expect(await continueTechbayFast(db, advisor(), roId, now)).toBeNull();
  });

  it("한 번에 견적이 꺼져 있으면 이어 가지 않는다", async () => {
    const roId = await techbayRo({}, 0);
    await finishIntake(roId, 45210);
    expect(await continueTechbayFast(db, advisor(), roId, now)).toBeNull();
  });
});

describe("업체 담당자 승인 기록", () => {
  async function issuedFast() {
    await turnOn("simple.techbay_fast");
    const roId = await techbayRo();
    const { estimateId } = await runTechbayFast(db, advisor(), roId, now);
    await saveShopInfo(db, ids.owner, { name: "외관수리", ceo: "김대표", bizNo: "220-81-62517", repairRegNo: "제2026-1호", address: "경기도", phone: "031-000-0000" });
    await issueEstimate(db, advisor(), estimateId!, now);
    return estimateId!;
  }
  const input = { name: "김과장", channel: "kakao", note: "카톡 14:20" };

  it("꺼져 있으면 기록하지 않는다", async () => {
    const id = await issuedFast();
    const r = await recordPartnerApprovals(db, advisor(), [id], input, now);
    expect(r.done).toEqual([]);
    expect(r.failed[0].why).toMatch(/꺼져/);
  });

  it("오늘 목록에서 여러 대 한 번에, 서명 없이 받은 곳·담당자를 남기고 작업 지시서로 넘어간다", async () => {
    const id = await issuedFast();
    await turnOn("simple.partner_approve");
    expect((await partnerAwaiting(db, now)).map((x) => x.id)).toEqual([id]);
    await expect(recordPartnerApprovals(db, advisor(), [id], { ...input, channel: "fax" }, now)).resolves.toMatchObject({ done: [], failed: [{ why: expect.stringMatching(/받은 곳/) }] });
    const r = await recordPartnerApprovals(db, advisor(), [id], input, now);
    expect(r.failed).toEqual([]);
    expect(r.done).toHaveLength(1);
    const e = await getEstimate(db, id);
    expect(e.status).not.toBe("sent");
    expect(await partnerAwaiting(db, now)).toEqual([]);
  });

  it("개인 고객 견적은 담당자 승인으로 기록할 수 없다", async () => {
    const id = await issuedFast();
    await turnOn("simple.partner_approve");
    const e = await getEstimate(db, id);
    const [ro] = await db.select().from(repairOrder).where(eq(repairOrder.id, e.repairOrderId));
    await db.update(customer).set({ kind: "person" }).where(eq(customer.id, ro.customerId));
    await expect(recordPartnerApproval(db, advisor(), id, { ...input, groups: approvalGroups(e.lines).map((g) => g.key) }, now)).rejects.toThrow(/업체 고객 견적이 아닙니다/);
  });
});
