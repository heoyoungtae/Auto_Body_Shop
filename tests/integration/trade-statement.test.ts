// 거래명세서(대표 양식, 테크베이 → 헤이딜러) — 대표 결정 2026-12-02 A안: 업체 외상 화면에서 고른 외상 출고 건으로 뽑기
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { customer, portalOrder, repairOrder, repairStatement } from "@/db/schema";
import { readSheet } from "@/modules/bank/sheet-read";
import { updateBusiness, type BusinessInput } from "@/modules/customer/service";
import { createBill } from "@/modules/money/credit";
import { saveTradeHead, saveTradeWork, splitWork, statementWork, techbayWork, tradePages, tradeStatement } from "@/modules/money/trade-statement";
import { tradeFileName, tradeXlsx } from "@/modules/money/trade-xlsx";
import { deliver } from "@/modules/repair/inspect";
import { DELIVERY_NOTICES } from "@/modules/repair/inspect-rules";
import { approvedRepair, PNG } from "./flow";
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
const now = new Date("2026-12-02T01:00:00Z");
const advisor = () => ({ id: ids.advisor, roles: ["advisor" as const] });
const acct = () => ({ id: ids.account, roles: ["accounting" as const] });
const tech = () => ({ id: ids.tech1, roles: ["technician" as const] });
const biz: BusinessInput = { bizNo: "220-81-62517", contactName: "", taxEmail: "", payTerm: "next_day", payDay: 10, creditLimitWon: null, invoiceMode: "monthly", portal: "techbay", portalUrl: "", portalNote: "" };
const handover = { payMethod: "credit", notices: Object.keys(DELIVERY_NOTICES), receiverName: "김과장", proxy: false, proxyNote: "", signaturePng: PNG, creditOk: true };

/** 테크베이 주문으로 들어와 외상 출고한 차 한 대 */
type SnapLine = { category: string; name: string; qty: number; unitWon: number; laborWon: number };
async function techbayCar(supply: number, items: { type: string; content: string }[], carName: string, customerId?: string, lines?: SnapLine[]) {
  const { roId, estimateId } = await approvedRepair(db, ids, now);
  const [ro] = await db.select().from(repairOrder).where(eq(repairOrder.id, roId));
  let cid = ro.customerId;
  if (customerId && customerId !== cid) {
    await db.update(repairOrder).set({ customerId }).where(eq(repairOrder.id, roId));
    cid = customerId;
  } else {
    await updateBusiness(db, ids.advisor, cid, "business", biz);
    await db.update(customer).set({ name: "피알앤디테크베이" }).where(eq(customer.id, cid));
  }
  await db.insert(repairStatement).values({ docNo: `IV-${roId.slice(0, 6)}`, repairOrderId: roId, estimateId, laborWon: supply, vatWon: supply / 10, totalWon: supply + supply / 10, issuedOn: "2026-12-02", snapshot: { carName: "아우디 Q5", lines: lines ?? [{ category: "spot", name: "앞범퍼 부분 도장", qty: 1, unitWon: 0, laborWon: supply - 10_000 }, { category: "part", name: "클립", qty: 2, unitWon: 5_000, laborWon: 0 }] } });
  await db.update(repairOrder).set({ status: "ready" }).where(eq(repairOrder.id, roId));
  await deliver(db, advisor(), roId, handover, now);
  if (ro.consultationId) await db.insert(portalOrder).values({ customerId: cid, platform: "techbay", extId: `h-${roId}`, consultationId: ro.consultationId, payload: { make: "아우디", model: "Q5 (FY)", carName, items } });
  return { roId, customerId: cid };
}

describe("거래명세서 규칙", () => {
  it("작업 요청 줄: [기능 정비] 빼고, 같은 줄 한 번, 고친 글 줄 나누기", () => {
    expect(techbayWork([{ type: "판금/도색", content: "조 앞 범퍼 측면 긁힘 - 부분도색" }, { type: "기능 정비", content: "판테라 메탈 주문" }, { type: "판금/도색", content: "조 앞 범퍼 측면 긁힘 -  부분도색" }])).toEqual(["조 앞 범퍼 측면 긁힘 - 부분도색"]);
    expect(splitWork("- 앞범퍼 한판도색\n\n• 휀다 판금 ")).toEqual(["앞범퍼 한판도색", "휀다 판금"]);
    expect(statementWork({ lines: [{ category: "paint", name: "앞범퍼 도장" }, { category: "part", name: "클립" }, { category: "paint", name: "앞범퍼 도장" }, { category: "part", name: "헤드램프 부품" }] })).toEqual(["앞범퍼 도장", "클립 (부품)", "헤드램프 부품"]);
    expect(tradePages([])).toEqual([[]]);
    expect(tradePages(Array.from({ length: 23 }, (_, i) => i)).map((p) => p.length)).toEqual([10, 10, 3]);
  });
});

describe("거래명세서", () => {
  it("칸은 모두 불러오고, 작업내용·머리 칸을 고쳐 기억, 청구서로 묶은 뒤에도 같게", async () => {
    const a = await techbayCar(120_000, [{ type: "판금/도색", content: "조 앞 범퍼 측면 긁힘 - 부분도색" }, { type: "기능 정비", content: "엔진오일 교환" }], "아우디 Q5 (FY) (17년~24년)");
    const b = await techbayCar(230_000, [{ type: "판금/도색", content: "트렁크 스포일러 - 한판도색" }], "기아 더 뉴 기아 레이 (22년~현재)", a.customerId, [{ category: "spot", name: "트렁크 스포일러 도장", qty: 1, unitWon: 0, laborWon: 220_000 }, { category: "part", name: "트렁크 엠블럼", qty: 1, unitWon: 10_000, laborWon: 0 }]);

    const v = await tradeStatement(db, a.customerId, {}, now);
    expect(v.rows).toHaveLength(2);
    const q5 = v.rows.find((r) => r.roId === a.roId)!;
    expect(q5).toMatchObject({ deliveredOn: "2026-12-02", carName: "아우디 Q5 (FY) (17년~24년)", kind: "피알앤디테크베이", supplyWon: 120_000, vatWon: 12_000, totalWon: 132_000, work: ["앞범퍼 부분 도장", "클립 (부품)"], workFrom: "statement" });
    // 작업내용은 견적 내용(사용자 2026-12-09): 부품 줄은 '(부품)' 병기
    expect(v.rows.find((r) => r.roId === b.roId)!.work).toEqual(["트렁크 스포일러 도장", "트렁크 엠블럼 (부품)"]);
    // 새 양식 항목별 금액(대표 2026-12-02): 부분도색 11만 + 부품(또는 기타) 1만 = 공급가액
    expect(q5.amounts).toEqual({ paint: 0, sheet: 0, restore: 0, bumper: 0, detach: 0, spot: 110_000, other: 10_000 });
    expect(v.amounts).toMatchObject({ spot: 330_000, other: 20_000 });
    expect(v.head).toMatchObject({ to: "피알앤디테크베이", date: "2026.12.02" });
    expect(v.total).toBe(385_000);

    // 머리 칸·작업내용 고치기(정비 기사는 못 함)
    await expect(saveTradeHead(db, tech(), a.customerId, { from: "x", to: "y", kind: "z" })).rejects.toThrow(/거래명세서/);
    await saveTradeHead(db, advisor(), a.customerId, { from: "[I동] 제이모터스", to: "헤이딜러", kind: "" });
    // 출고일이 지나 확정된 거래명세서: 까닭을 적어야 고치고 고침본이 된다
    expect((await saveTradeWork(db, advisor(), a.customerId, [{ statementId: q5.statementId, text: "조 앞 범퍼 측면 긁힘 - 한판도색\n조 앞 휀다 판금" }], "업체 요청")).changed).toBe(1);
    const v2 = await tradeStatement(db, a.customerId, { statementIds: [q5.statementId] }, now);
    expect(v2.rows).toHaveLength(1);
    expect(v2.rows[0]).toMatchObject({ edited: true, workFrom: "edited", work: ["조 앞 범퍼 측면 긁힘 - 한판도색", "조 앞 휀다 판금"] });
    expect(v2.head).toMatchObject({ from: "[I동] 제이모터스", to: "헤이딜러", kind: "피알앤디테크베이", fromAuto: false, kindAuto: true });

    // 비우면 견적 내용으로 돌아감
    await saveTradeWork(db, advisor(), a.customerId, [{ statementId: q5.statementId, text: " " }], "되돌림");
    expect((await tradeStatement(db, a.customerId, { statementIds: [q5.statementId] }, now)).rows[0].workFrom).toBe("statement");

    // 청구서로 묶으면 청구서 기준(청구일자 = 발행일), 엑셀도 같은 칸
    const bill = await createBill(db, acct(), a.customerId, v.rows.map((r) => r.statementId), "", new Date("2026-12-05T01:00:00Z"));
    const vb = await tradeStatement(db, a.customerId, { billId: bill.id }, now);
    expect(vb.rows.map((r) => r.billNo)).toEqual([bill.docNo, bill.docNo]);
    expect(vb.head.date).toBe("2026.12.05");
    expect((await tradeStatement(db, a.customerId, {}, now)).rows).toHaveLength(0);
    const grid = readSheet(new Uint8Array(tradeXlsx(vb)), "x.xlsx");
    const flat = grid.flat().map(String);
    expect(flat).toContain("거 래 명 세 서");
    expect(flat).toContain("[I동] 제이모터스");
    expect(flat).toContain("헤이딜러");
    expect(flat).toContain("기아 더 뉴 기아 레이 (22년~현재)");
    expect(flat).toContain("트렁크 스포일러 도장\n트렁크 엠블럼 (부품)");
    expect(grid.flat()).toContain(385_000);
    // 새 양식 칸: 구분 칸 없음, 항목별 금액 머리줄과 값
    for (const h of ["도색", "판금", "복원", "범퍼 오버홀", "탈부착\n(부위별)", "부분도색\n(소형 부품 도색 포함)", "부품\n(또는 기타)"]) expect(flat).toContain(h);
    expect(flat).not.toContain("구분");
    const head = grid.find((r) => r.map(String).includes("순번"))!.map(String);
    expect(head.slice(1, 9)).toEqual(["순번", "출고일자", "차종", "차량번호", "공급가액", "세액", "합계", "정비 및 수리 작업내용\n(자세히 기재)"]);
    const car = grid.find((r) => r.map(String).includes("트렁크 스포일러 도장\n트렁크 엠블럼 (부품)"))!;
    expect(car.slice(10, 18)).toEqual([null, null, null, null, null, 220_000, 10_000, 230_000]);
    expect(tradeFileName(vb)).toBe("거래명세서_피알앤디테크베이_20261205.xlsx");

    // 다른 업체 청구서는 못 봄
    const [other] = await db.insert(customer).values({ name: "다른 업체", kind: "business" }).returning();
    await expect(tradeStatement(db, other.id, { billId: bill.id }, now)).rejects.toThrow(/이 업체의 청구서가 아닙니다/);
    await expect(saveTradeWork(db, advisor(), other.id, [{ statementId: q5.statementId, text: "x" }])).rejects.toThrow(/외상 출고 건이 아닌/);
    void b;
  });

  it("정비명세서 내역이 없으면 테크베이 작업 요청 글", async () => {
    const c = await techbayCar(50_000, [{ type: "판금/도색", content: "본넷 - 한판도색" }], "현대 아반떼", undefined, []);
    const row = (await tradeStatement(db, c.customerId, {}, now)).rows.find((r) => r.roId === c.roId)!;
    expect(row).toMatchObject({ work: ["본넷 - 한판도색"], workFrom: "techbay" });
  });
});
