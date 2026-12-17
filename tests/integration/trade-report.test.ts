// 업체 거래보고(거래 장부) 엑셀로 지난 매입 넣기(대표 2026-12-15): 품목 등록 + 날짜별 발주서 + 그 날짜 입고, 두 번 넣지 않음
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import * as schema from "@/db/schema";
import { listPayables } from "@/modules/money/payable";
import { writeXlsx } from "@/modules/platform/xlsx-write";
import { saveItem } from "@/modules/purchase/stock";
import { createSupplier } from "@/modules/purchase/supplier";
import { commitTradeReport, previewTradeReport, storeTradeReport, type TradeChoice } from "@/modules/purchase/trade-report";
import { readTradeGrid } from "@/modules/purchase/trade-rules";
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
const owner = () => ({ id: ids.owner, roles: ["owner" as const] });
const manager = () => ({ id: ids.manager, roles: ["plant_manager" as const] });

type Row = (string | number | null)[];
/** 업체 장부 프로그램이 내보낸 모양(제목·업체·장부명·머리줄·날짜는 첫 줄만·합계 줄) */
function report(days: [string, [string, number, number | string][]][]) {
  const rows: Row[] = [["기간별 거래보고"], ["진성"], ["장부명: 제이 모터스", null, null, null, null, null, null, "보고 기간: 2026년 11월 17일부터 2026년 12월 15일까지"], ["날짜", "구분", "계정과목", "적요", "수량", "단가", "금액", "세액", "거래금액", "결제액", "잔액"]];
  let all = 0;
  for (const [date, lines] of days) {
    const supply = lines.reduce((a, [, q, p]) => a + (typeof p === "number" ? q * p : 0), 0);
    all += supply;
    lines.forEach(([n, q, p], i) => {
      const amt = typeof p === "number" ? q * p : null;
      rows.push(i === 0 ? [date, "출고", "매출", n, q, p, amt, amt == null ? null : amt / 10, Math.round(supply * 1.1), null, null] : [null, null, null, n, q, p, amt, amt == null ? null : amt / 10, null, null, null]);
    });
  }
  rows.push(["입고금액계", null, 0, "입고세액계", 0, "반입금액계", 0, "반입세액계", 0, "입금합계", 0]);
  rows.push(["출고금액계", null, all, "출고세액계", all / 10, "반출금액계", 0, "반출세액계", 0, "출금합계", 0]);
  return new Uint8Array(writeXlsx([{ name: "기간별 거래보고", rows }]));
}
const DAYS: [string, [string, number, number | string][]][] = [
  ["2026-11-17", [["공구다이", 1, 42000], ["우찌핀", 5, 10000], ["자석막대", 1, 5000]]],
  ["2026-11-24", [["공구다이", 1, 42000], ["전동임팩(중고)", 1, "서비스"], ["WD 1박스", 1, 59000]]],
];
const pick = (pv: Awaited<ReturnType<typeof previewTradeReport>>): TradeChoice[] =>
  pv.items.map((r) => ({ key: r.key, itemId: r.match === "same" ? r.itemId! : "new", name: r.name, kind: r.kind, expCategory: r.expCategory, trackMode: r.trackMode, unit: r.unit }));

describe("거래보고 읽기", () => {
  it("날짜를 이어 읽고, 서비스 줄은 0원, 합계 줄은 출고금액계로", async () => {
    const { readSheet } = await import("@/modules/bank/sheet-read");
    const r = readTradeGrid(readSheet(report(DAYS), "a.xlsx"));
    expect(r.supplierName).toBe("진성");
    expect(r.days.map((d) => [d.date, d.lines.length])).toEqual([["2026-11-17", 3], ["2026-11-24", 3]]);
    expect(r.days[1].lines[1]).toMatchObject({ name: "전동임팩(중고)", unitWon: 0, free: true });
    expect(r.readSupplyWon).toBe(42000 + 50000 + 5000 + 42000 + 59000);
  });
});

describe("거래보고로 지난 매입 넣기", () => {
  it("품목 등록 → 날짜별 발주서 → 그 날짜 입고, 채무는 입고일, 다시 올리면 건너뜀", async () => {
    const supId = await createSupplier(db, manager(), { name: "진성", bizNo: "", kinds: ["consumable"], items: "", contactName: "", phone: "", email: "", leadDays: null, returnTerms: "", docs: [], note: "", payTerm: "month_end" }, new Date("2026-11-01T01:00:00Z"));
    // 이미 있는 품목은 그대로 쓴다
    const pinId = await saveItem(db, owner(), null, { name: "우찌핀", kind: "consumable", spec: "", unit: "개", location: "", safetyQty: 0, unitWon: 10000, expiryTracked: false, supplierId: supId, openingQty: 0 }, new Date("2026-11-01T01:00:00Z"));
    await expect(storeTradeReport(manager(), { name: "a.xlsx", bytes: report(DAYS) })).rejects.toThrow("대표");
    const path = await storeTradeReport(owner(), { name: "a.xlsx", bytes: report(DAYS) });
    const pv = await previewTradeReport(db, path, null);
    expect(pv.supplier?.id).toBe(supId);
    expect(pv.items.length).toBe(5);
    expect(pv.items.find((r) => r.name === "우찌핀")).toMatchObject({ match: "same", itemId: pinId, expCategory: "consumable" });
    expect(pv.items.find((r) => r.name === "공구다이")).toMatchObject({ match: "new", expCategory: "equipment", trackMode: "none" });
    expect(pv.items.find((r) => r.name === "WD 1박스")?.unit).toBe("박스");
    expect(pv.days.map((d) => [d.date, d.total, d.readTotalWon])).toEqual([["2026-11-17", 106700, 106700], ["2026-11-24", 111100, 111100]]);

    const r = await commitTradeReport(db, owner(), { path, supplierId: supId, choices: pick(pv) });
    expect(r.added).toBe(4);
    expect(r.made).toHaveLength(2);
    const pos = await db.select().from(schema.purchaseOrder).where(eq(schema.purchaseOrder.supplierId, supId)).orderBy(schema.purchaseOrder.docNo);
    expect(pos.map((o) => [o.docNo.slice(0, 7), o.status, o.totalWon])).toEqual([["PO-2611", "received", 106700], ["PO-2611", "received", 111100]]);
    expect(pos[0].receivedAt?.toISOString()).toBe("2026-11-17T03:00:00.000Z");
    expect(pos[1].approvedAt?.toISOString()).toBe("2026-11-24T03:00:00.000Z");
    // 같은 품명(공구다이)은 한 품목, 우찌핀은 기존 품목에 5개 들어옴
    const items = await db.select().from(schema.stockItem);
    expect(items.filter((i) => i.name === "공구다이")).toHaveLength(1);
    expect(items.find((i) => i.id === pinId)?.qty).toBe(5);
    expect(items.find((i) => i.name === "공구다이")).toMatchObject({ trackMode: "none", expCategory: "equipment", supplierId: supId });
    // 채무: 입고일에 생기고 말일 결제
    const pays = (await listPayables(db, supId)).sort((a, b) => a.accruedOn.localeCompare(b.accruedOn));
    expect(pays.map((p) => [p.accruedOn, p.amountWon, p.dueOn])).toEqual([["2026-11-17", 106700, "2026-11-30"], ["2026-11-24", 111100, "2026-11-30"]]);
    // 알림은 보내지 않는다
    expect(await db.select().from(schema.notification)).toHaveLength(0);

    // 같은 파일을 다시 넣으면 막고, 겹친 날짜가 있는 다음 파일은 새 날짜만
    const pv2 = await previewTradeReport(db, path, supId);
    expect(pv2.days.every((d) => d.doneNo)).toBe(true);
    await expect(commitTradeReport(db, owner(), { path, supplierId: supId, choices: pick(pv2) })).rejects.toThrow("이미 넣은 날짜");
    const next: typeof DAYS = [DAYS[1], ["2026-12-01", [["공구다이", 2, 42000]]]];
    const path3 = await storeTradeReport(owner(), { name: "b.xlsx", bytes: report(next) });
    const pv3 = await previewTradeReport(db, path3, supId);
    expect(pv3.items.find((r) => r.name === "공구다이")?.match).toBe("same");
    const r3 = await commitTradeReport(db, owner(), { path: path3, supplierId: supId, choices: pick(pv3) });
    expect(r3).toMatchObject({ added: 0, doneDays: ["2026-11-24"] });
    expect(r3.made[0].slice(0, 7)).toBe("PO-2612");
  });
});

describe("업체 품명 기억(대표 2026-12-17)", () => {
  it("이름이 다른 기존 품목에 사람이 맞추면 업체 품명을 남겨, 다음 서류는 저절로 같은 품목", async () => {
    const supId = await createSupplier(db, manager(), { name: "진성", bizNo: "", kinds: ["consumable"], items: "", contactName: "", phone: "", email: "", leadDays: null, returnTerms: "", docs: [], note: "", payTerm: "month_end" }, new Date("2026-11-01T01:00:00Z"));
    // 우리 품목은 표준 이름(가니시), 업체 서류는 '가니쉬'
    const itemId = await saveItem(db, owner(), null, { name: "코나 하단 가니시", kind: "consumable", spec: "", unit: "개", location: "", safetyQty: 0, unitWon: 9000, expiryTracked: false, supplierId: supId, openingQty: 0 }, new Date("2026-11-01T01:00:00Z"));
    const one: typeof DAYS = [["2026-11-17", [["코나 하단 가니쉬", 1, 9000]]]];
    const path = await storeTradeReport(owner(), { name: "a.xlsx", bytes: report(one) });
    const pv = await previewTradeReport(db, path, supId);
    expect(pv.items[0].match).toBe("similar");
    await commitTradeReport(db, owner(), { path, supplierId: supId, choices: pv.items.map((r) => ({ ...pick(pv)[0], itemId })) });
    const [sp] = await db.select().from(schema.supplierPrice).where(eq(schema.supplierPrice.itemId, itemId));
    expect(sp.supName).toBe("코나 하단 가니쉬");
    const path2 = await storeTradeReport(owner(), { name: "b.xlsx", bytes: report([["2026-11-24", [["코나 하단 가니쉬", 2, 9000]]]]) });
    const pv2 = await previewTradeReport(db, path2, supId);
    expect(pv2.items[0]).toMatchObject({ match: "same", itemId });
  });
});

describe("이미 지출 결의로 낸 날짜", () => {
  it("금액·날짜가 맞는 결의를 미리 고르고, 그 날짜는 품목·입고만(낼 돈 없음), 건너뜀은 넣지 않음", async () => {
    const { createExpense } = await import("@/modules/money/expense");
    const supId = await createSupplier(db, manager(), { name: "진성", bizNo: "", kinds: ["consumable"], items: "", contactName: "", phone: "", email: "", leadDays: null, returnTerms: "", docs: [], note: "", payTerm: "month_end" }, new Date("2026-11-01T01:00:00Z"));
    // 11-17분 106,700원을 업체 이음 없이 받는 이 이름만 적어 결의(현금)
    const ex = await createExpense(db, { id: ids.owner, roles: ["owner"] }, { category: "equipment", supplierId: "", payeeName: "진성 공구", sourceKind: "none", sourceId: "", purpose: "공구 구입", supplyWon: 97_000, vatWon: 9_700, evidenceKind: "receipt", evidenceNo: "", evidenceOn: "2026-11-18", dueOn: "", payMethod: "cash", files: [] }, new Date("2026-11-18T01:00:00Z"));
    const next: typeof DAYS = [...DAYS, ["2026-12-01", [["공구다이", 2, 42000]]]];
    const path = await storeTradeReport(owner(), { name: "a.xlsx", bytes: report(next) });
    const pv = await previewTradeReport(db, path, supId);
    expect(pv.expenses.map((e) => e.amountWon)).toEqual([106700]);
    expect(pv.days.map((d) => d.action)).toEqual([pv.expenses[0].id, "add", "add"]);
    expect(ex.approvalDocId).toBeTruthy();
    const r = await commitTradeReport(db, owner(), { path, supplierId: supId, choices: pick(pv), dayActions: { "2026-11-17": pv.expenses[0].id, "2026-11-24": "add", "2026-12-01": "skip" } });
    expect(r.made).toHaveLength(2);
    expect(r.skippedDays).toEqual(["2026-12-01"]);
    expect(r.paidNos[0]).toContain(pv.expenses[0].docNo);
    // 낼 돈은 11-24분만
    const pays = await listPayables(db, supId);
    expect(pays.map((p) => [p.accruedOn, p.amountWon])).toEqual([["2026-11-24", 111100]]);
    // 건너뛴 날에만 나온 품명은 등록하지 않는다(공구다이는 다른 날에도 있어 등록됨)
    const pos = await db.select().from(schema.purchaseOrder).where(eq(schema.purchaseOrder.supplierId, supId));
    expect(pos.find((o) => o.paidByExpenseId)?.note).toContain("이미 냄");
    // 건너뛴 날짜는 다음에 다시 넣을 수 있다
    const pv2 = await previewTradeReport(db, path, supId);
    expect(pv2.days.map((d) => !!d.doneNo)).toEqual([true, true, false]);
  });
});

/** 다른 업체 프로그램 모양(대표 2026-12-16 재승상사): 날짜 줄마다·규격 칸·금액 0원(그냥 준 것)·[일계]·[전체합계] */
function salesReport() {
  const rows: Row[] = [
    ["<거래처별 매출매입현황>"],
    [" "],
    ["상호(성명)", "제이모터스"],
    [" "],
    ["거래처명", "날짜", "품목명", "규격", "수량 ", "단가 ", "금액 ", "세액 "],
    ["제이모터스", "2026.11.27", "커버링테이프", "1500mm", 1, 55000, 55000, 5500],
    ["제이모터스", "2026.11.27", "커버링테이프", "900mm", 1, 65000, 65000, 6500],
    ["제이모터스", "2026.11.27", "PPS아답타", "", 4, 30000, 0, 0],
    ["제이모터스", "2026.11.27", "에코퍼티", "", 1, 42000, 42000, 4200],
    ["제이모터스", "2026.11.27", "1구 건걸이대", "개", 7, 8000, 56000, 5600],
    [null, null, null, null, null, "[일계]", 218000, 21800],
    ["제이모터스", "2026.12.03", "부품상자", "2호", 10, 2500, 25000, 2500],
    [null, null, null, null, null, "[일계]", 25000, 2500],
    [null, null, null, null, null, "[전체합계]", 243000, 24300],
  ];
  return new Uint8Array(writeXlsx([{ name: "매출매입현황", rows }]));
}

describe("다른 업체 양식(규격·무상 줄·일계)", () => {
  it("규격은 품명에 붙이고, 금액 0원은 무상 0원, [일계]·[전체합계]를 합계로, 유효기간 품목은 유효기간을 받아 로트로", async () => {
    const { readSheet } = await import("@/modules/bank/sheet-read");
    const r = readTradeGrid(readSheet(salesReport(), "a.xlsx"));
    expect(r.supplierName).toBeNull();
    expect(r.days[0].lines.map((l) => l.name)).toEqual(["커버링테이프 1500mm", "커버링테이프 900mm", "PPS아답타", "에코퍼티", "1구 건걸이대"]);
    expect(r.days[0].lines[2]).toMatchObject({ unitWon: 0, listWon: 30000, free: true });
    expect(r.days.map((d) => d.readTotalWon)).toEqual([239800, 27500]);
    expect([r.readSupplyWon, r.readVatWon]).toEqual([243000, 24300]);

    const supId = await createSupplier(db, manager(), { name: "재승상사", bizNo: "", kinds: ["consumable"], items: "", contactName: "", phone: "", email: "", leadDays: null, returnTerms: "", docs: [], note: "", payTerm: "month_end" }, new Date("2026-11-01T01:00:00Z"));
    const putty = await saveItem(db, owner(), null, { name: "에코퍼티", kind: "consumable", spec: "", unit: "개", location: "", safetyQty: 0, unitWon: 42000, expiryTracked: true, trackMode: "qty", supplierId: supId, openingQty: 0 }, new Date("2026-11-01T01:00:00Z"));
    const path = await storeTradeReport(owner(), { name: "a.xlsx", bytes: salesReport() });
    const pv = await previewTradeReport(db, path, supId);
    expect(pv.days.map((d) => [d.total, d.readTotalWon])).toEqual([[239800, 239800], [27500, 27500]]);
    const row = pv.items.find((x) => x.name === "에코퍼티")!;
    expect(row).toMatchObject({ match: "same", itemId: putty, expiryIds: [putty] });
    expect(pv.items.find((x) => x.name === "PPS아답타")).toMatchObject({ lastUnitWon: 30000, freeTimes: 1 });
    const choices = pick(pv);
    await expect(commitTradeReport(db, owner(), { path, supplierId: supId, choices })).rejects.toThrow("유효기간 칸");
    const withExp = choices.map((c) => (c.itemId === putty ? { ...c, expiresOn: "2027-11-30" } : c));
    const done = await commitTradeReport(db, owner(), { path, supplierId: supId, choices: withExp });
    expect(done.made).toHaveLength(2);
    const lots = await db.select().from(schema.stockLot).where(eq(schema.stockLot.itemId, putty));
    expect(lots.map((l) => [l.expiresOn, l.qty])).toEqual([["2027-11-30", 1]]);
    // 무상 줄은 낼 돈에 들어가지 않고, 새 품목 단가는 적힌 단가
    const pays = (await listPayables(db, supId)).sort((a, b) => a.accruedOn.localeCompare(b.accruedOn));
    expect(pays.map((p) => p.amountWon)).toEqual([239800, 27500]);
    const items = await db.select().from(schema.stockItem);
    expect(items.find((i) => i.name === "PPS아답타")?.unitWon).toBe(30000);
    expect(items.filter((i) => i.name.startsWith("커버링테이프"))).toHaveLength(2);
  });
});

describe("금액·합계 오류 알림", () => {
  it("금액≠수량×단가, 세액≠10%, 일계·전체합계가 줄 합과 다르면 확인할 것으로", async () => {
    const rows: Row[] = [
      ["거래처명", "날짜", "품목명", "규격", "수량", "단가", "금액", "세액"],
      ["제이모터스", "2026.11.27", "커버링테이프", "1500mm", 2, 55000, 100000, 10000],
      ["제이모터스", "2026.11.27", "부품상자", "2호", 10, 2500, 25000, 3000],
      [null, null, null, null, null, "[일계]", 125000, 13000],
      [null, null, null, null, null, "[전체합계]", 300000, 30000],
    ];
    const r = readTradeGrid(rows);
    expect(r.issues.map((x) => x.name)).toEqual(["커버링테이프 1500mm", "부품상자 2호"]);
    expect(r.issues[0].msg).toContain("수량×단가 110,000원");
    expect(r.issues[1].msg).toContain("세액 3,000원");
    const supId = await createSupplier(db, manager(), { name: "재승상사", bizNo: "", kinds: ["consumable"], items: "", contactName: "", phone: "", email: "", leadDays: null, returnTerms: "", docs: [], note: "", payTerm: "month_end" }, new Date("2026-11-01T01:00:00Z"));
    const path = await storeTradeReport(owner(), { name: "a.xlsx", bytes: new Uint8Array(writeXlsx([{ name: "s", rows }])) });
    const pv = await previewTradeReport(db, path, supId);
    expect(pv.issues.map((x) => x.date)).toEqual(["2026-11-27", "2026-11-27", "2026-11-27", "전체"]);
    expect(pv.issues[2].msg).toContain("업체 장부 138,000원");
    expect(pv.issues[3].msg).toContain("업체 전체 합계 300,000원");
  });
});

describe("고른 품명만 넣기", () => {
  it("체크를 뺀 품명은 줄·품목 등록에서 빠지고, 줄이 다 빠진 날짜는 발주서를 만들지 않음", async () => {
    const supId = await createSupplier(db, manager(), { name: "진성", bizNo: "", kinds: ["consumable"], items: "", contactName: "", phone: "", email: "", leadDays: null, returnTerms: "", docs: [], note: "", payTerm: "month_end" }, new Date("2026-11-01T01:00:00Z"));
    const path = await storeTradeReport(owner(), { name: "a.xlsx", bytes: report(DAYS) });
    const pv = await previewTradeReport(db, path, supId);
    expect(pv.days[0].byItem[pv.items.find((x) => x.name === "우찌핀")!.key]).toEqual({ supply: 50000, lines: 1 });
    // 11-17에만 나온 우찌핀·자석막대와, 두 날 다 나온 공구다이를 빼면 11-17은 줄이 없어 발주서 없음
    const offs = new Set(["우찌핀", "자석막대", "공구다이"]);
    const choices = pick(pv).map((c, i) => ({ ...c, on: !offs.has(pv.items[i].name) }));
    const r = await commitTradeReport(db, owner(), { path, supplierId: supId, choices });
    expect(r.made).toHaveLength(1);
    expect(r.added).toBe(2);
    const [po] = await db.select().from(schema.purchaseOrder).where(eq(schema.purchaseOrder.supplierId, supId));
    expect(po.totalWon).toBe(64900);
    expect(po.note).toContain("넣지 않은 품명: 공구다이");
    const names = (await db.select().from(schema.stockItem)).map((i) => i.name);
    expect(names).not.toContain("공구다이");
    await expect(commitTradeReport(db, owner(), { path, supplierId: supId, choices: choices.map((c) => ({ ...c, on: false })) })).rejects.toThrow();
  });
});

/** 페인트코리아 거래내역 모양(대표 2026-12-16): '적요/품목명'·단위(용량) 칸·한 날짜에 전표 여럿(거래금액은 전표 첫 줄)·0원 시편·반입 */
function paintReport() {
  const rows: Row[] = [
    ["제이모터스 헤이딜러 거래내역"],
    ["날 짜", "구분", "적요/품목명", "단 위", "수 량", "단 가", "금 액", "세 액", "거래금액", "결 제 액", "잔 액"],
    [null, null, null, null, 0, 0, 0, 0, 0, 0, 0],
    ["2026-12-09", "매출", "프라임)SAW(3) 아반떼외", "Q", 1, 50000, 50000, 5000, 55000, 0, 55000],
    [null, null, "K23 수용성 시편 닛산", "EA", 1, 0, 0, 0, 0, 0, 0],
    ["2026-12-09", "매출", "하이탄-MS 크리어 속건", "4L", 2, 38000, 76000, 7600, 83600, 0, 138600],
    ["2026-12-09", "반입", "하이탄-MS 크리어 속건", "4L", -2, 38000, -76000, -7600, -83600, 0, 55000],
    ["2026-12-10", "매출", "Q-0130 워터큐", "0.5L", 1, 20000, 20000, 2000, 33000, 0, 88000],
    [null, null, "Q-0130 워터큐", "0.9L", 1, 10000, 10000, 1000, 0, 0, 0],
  ];
  return new Uint8Array(writeXlsx([{ name: "Sheet", rows }]));
}

describe("페인트코리아 양식·기입력 중복", () => {
  it("단위 용량을 품명에, 한 날 전표 합계를 더하고, 반입은 산 줄에서 빼며, 앱에 이미 적은 발주와 같은 줄을 알림", async () => {
    const { readSheet } = await import("@/modules/bank/sheet-read");
    const r = readTradeGrid(readSheet(paintReport(), "a.xlsx"));
    expect(r.supplierName).toBeNull();
    expect(r.days.map((d) => [d.date, d.lines.map((l) => l.name), d.readTotalWon])).toEqual([
      ["2026-12-09", ["프라임)SAW(3) 아반떼외", "K23 수용성 시편 닛산"], 55000],
      ["2026-12-10", ["Q-0130 워터큐 0.5L", "Q-0130 워터큐 0.9L"], 33000],
    ]);
    expect(r.days[0].lines[1]).toMatchObject({ free: true, unitWon: 0 });
    expect(r.issues.map((x) => x.msg)).toEqual(["반품 2개를 같은 날 산 줄에서 뺐습니다"]);

    const supId = await createSupplier(db, manager(), { name: "페인트코리아", bizNo: "", kinds: ["paint"], items: "", contactName: "", phone: "", email: "", leadDays: null, returnTerms: "", docs: [], note: "", payTerm: "month_end" }, new Date("2026-11-01T01:00:00Z"));
    // 12-10 워터큐 0.5L 한 통은 앱에서 이미 발주해 둠(이 화면 밖)
    const { createOrder } = await import("@/modules/purchase/order");
    const wq = await saveItem(db, owner(), null, { name: "Q-0130 워터큐", kind: "consumable", spec: "", unit: "개", location: "", safetyQty: 0, unitWon: 20000, expiryTracked: false, supplierId: supId, openingQty: 0 }, new Date("2026-11-01T01:00:00Z"));
    await createOrder(db, owner(), { kind: "stock", supplierId: supId, lines: [{ name: "Q-0130 워터큐", qty: 1, unitWon: 20000, stockItemId: wq }] }, new Date("2026-12-10T02:00:00Z"));
    const path = await storeTradeReport(owner(), { name: "a.xlsx", bytes: paintReport() });
    const pv = await previewTradeReport(db, path, supId);
    expect(pv.days.map((d) => [d.total, d.readTotalWon, d.dupLines, d.action])).toEqual([
      [55000, 55000, 0, "add"],
      [33000, 33000, 1, "add"],
    ]);
    expect(pv.issues[0].msg).toContain("1줄이 이미 입력된 발주 PO-2612");
    expect(pv.items.find((x) => x.name.startsWith("프라임)"))?.expCategory).toBe("paint");
  });
});

describe("거래명세서 짝 맞추기·겹친 품목 합치기(대표 2026-12-18)", () => {
  it("같은 업체·수량·단가, 명세서 날짜가 발주일 이후면 짝 → 품목이 둘이면 합치기 권함, 합치면 기록이 옮겨감", async () => {
    const { createOrder } = await import("@/modules/purchase/order");
    const { mergeItems } = await import("@/modules/purchase/item-merge");
    const supId = await createSupplier(db, manager(), { name: "진성", bizNo: "", kinds: ["consumable"], items: "", contactName: "", phone: "", email: "", leadDays: null, returnTerms: "", docs: [], note: "", payTerm: "month_end" }, new Date("2026-11-01T01:00:00Z"));
    const item = (name: string) => saveItem(db, owner(), null, { name, kind: "consumable", spec: "", unit: "개", location: "", safetyQty: 0, unitWon: 7000, expiryTracked: false, supplierId: supId, openingQty: 0 }, new Date("2026-11-01T01:00:00Z"));
    const a = await item("트렁크 마크");
    const b = await item("캐스퍼 트렁크 마크");
    const order = async (itemId: string, name: string, on: string, qty: number) => {
      const id = await createOrder(db, owner(), { kind: "stock", supplierId: supId, dueOn: on, lines: [{ name, qty, unitWon: 7000, stockItemId: itemId }] }, new Date(`${on}T03:00:00Z`));
      await db.update(schema.purchaseOrder).set({ status: "sent", sentAt: new Date(`${on}T03:00:00Z`) }).where(eq(schema.purchaseOrder.id, id));
      return (await db.select({ docNo: schema.purchaseOrder.docNo }).from(schema.purchaseOrder).where(eq(schema.purchaseOrder.id, id)))[0].docNo;
    };
    const po1 = await order(a, "트렁크 마크", "2026-11-17", 1);
    const po2 = await order(b, "캐스퍼 트렁크 마크", "2026-11-24", 1);
    // 발주일(11-30)보다 명세서 날짜(11-24)가 앞서는 줄은 짝이 아님
    await order(b, "캐스퍼 트렁크 마크", "2026-11-30", 2);
    const path = await storeTradeReport(owner(), { name: "a.xlsx", bytes: report([["2026-11-18", [["트렁크마크(캐스퍼)", 1, 7000]]], ["2026-11-24", [["트렁크마크(캐스퍼)", 1, 7000], ["트렁크마크(캐스퍼)", 2, 7000]]]]) });
    const pv = await previewTradeReport(db, path, supId);
    const row = pv.items.find((r) => r.name === "트렁크마크(캐스퍼)")!;
    expect(row.match).toBe("same");
    expect(row.merge.map((m) => [m.name, m.docNos])).toEqual(expect.arrayContaining([["트렁크 마크", [po1]], ["캐스퍼 트렁크 마크", [po2]]]));
    expect(row.merge.length).toBe(2);
    // 짝 맞은 줄은 기입력으로 보고, 짝 없는 2개 줄은 남음
    expect(pv.days.map((d) => d.dupLines)).toEqual([1, 1]);

    await expect(mergeItems(db, manager(), a, [b])).resolves.toEqual({ keep: "트렁크 마크", merged: ["캐스퍼 트렁크 마크"] });
    const lines = await db.select({ itemId: schema.purchaseLine.stockItemId }).from(schema.purchaseLine);
    expect(lines.every((l) => l.itemId === a)).toBe(true);
    expect(await db.select().from(schema.stockItem).where(eq(schema.stockItem.id, b))).toEqual([]);
    const [log] = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "stock.item_merge"));
    expect(log).toMatchObject({ entityId: a });
    const pv2 = await previewTradeReport(db, path, supId);
    expect(pv2.items.find((r) => r.name === "트렁크마크(캐스퍼)")).toMatchObject({ match: "same", itemId: a, merge: [] });
  });
});
