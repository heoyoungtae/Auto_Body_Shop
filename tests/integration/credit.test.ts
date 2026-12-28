// 업체 고객 외상(외상매출금)·거래처 청구서·업체 주문 앱(테크베이) — 대표 결정 2026-11-17
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { saveNotifyBasis } from "@/modules/platform/notify-basis-store";
import { appConfig, bankTx, estimate, policySetting, notification, consultation, customer, portalOrder, repairOrder, repairStatement, vehicle, vehicleColor, workOrder, workStep } from "@/db/schema";
import { vehicleById } from "@/modules/customer/colors";
import { billPayFromTx, candidatesFor, linkTx, runMatching, unlinkTx } from "@/modules/bank/service";
import { readSheet } from "@/modules/bank/sheet-read";
import { hometaxFile, invoiceTodos } from "@/modules/money/tax-invoice";
import { saveShopInfo } from "@/modules/platform/shop";
import { consentState, createBusinessCustomer, updateBusiness, type BusinessInput } from "@/modules/customer/service";
import { myTodos } from "@/modules/dashboard/todo";
import { billView, cancelBill, createBill, creditAccounts, creditCheck, creditLedger, recordBillPayment, setBillInvoice } from "@/modules/money/credit";
import { billDueDate, creditWarnings, monthlyInvoiceDeadline, reachedSteps } from "@/modules/money/credit-rules";
import { customerReceivables } from "@/modules/money/receipts";
import { techbayIntakeOrders, techbayMissedInfo, techbayMissedSettings, techbaySkipMissed, techbayWaitingCount, importTechbayOrders, markPortalStep, portalOrderView, refreshTechbayOrder, syncTechbayReception, techbayLogin, techbayOrders, techbayRequestCode, techbayStatus, techbayWatchBadge, techbayWatchSettings, techbayWatchTick, techbayRefreshStates, liveOf } from "@/modules/partner/service";
import { deliver } from "@/modules/repair/inspect";
import { carFillTargets, carFillTick } from "@/modules/partner/techbay-car";
import { reqPhotosOf } from "@/modules/partner/techbay-req-photos";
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
const now = new Date("2026-11-10T01:00:00Z"); // 서울 2026-11-10(화)
const owner = () => ({ id: ids.owner, roles: ["owner" as const] });
const advisor = () => ({ id: ids.advisor, roles: ["advisor" as const] });
const acct = () => ({ id: ids.account, roles: ["accounting" as const] });
const tech = () => ({ id: ids.tech1, roles: ["technician" as const] });

const biz = (over: Partial<BusinessInput> = {}): BusinessInput => ({
  bizNo: "220-81-62517",
  contactName: "김과장",
  taxEmail: "tax@example.com",
  payTerm: "next_day",
  payDay: 10,
  creditLimitWon: 1_000_000,
  invoiceMode: "monthly",
  portal: "none",
  portalUrl: "",
  portalNote: "",
  ...over,
});

/** 업체 고객의 출고 대기 수리 건(명세서 발급까지) */
async function readyBiz(total: number, at = now) {
  const { roId, estimateId } = await approvedRepair(db, ids, at);
  const [ro] = await db.select().from(repairOrder).where(eq(repairOrder.id, roId));
  const [c] = await db.select().from(customer).where(eq(customer.id, ro.customerId));
  if (c.kind !== "business") await updateBusiness(db, ids.advisor, c.id, "business", biz());
  await db.insert(repairStatement).values({ docNo: `IV-${roId.slice(0, 6)}`, repairOrderId: roId, estimateId, partsWon: 0, laborWon: total - Math.floor(total / 11), vatWon: Math.floor(total / 11), totalWon: total, issuedOn: "2026-11-10" });
  await db.update(repairOrder).set({ status: "ready" }).where(eq(repairOrder.id, roId));
  return { roId, customerId: c.id };
}
const handover = (payMethod: string, creditOk = false) => ({ payMethod, notices: Object.keys(DELIVERY_NOTICES), receiverName: "김과장", proxy: false, proxyNote: "", signaturePng: PNG, creditOk });

describe("업체 외상 규칙", () => {
  it("받을 날·세금계산서 기한·진행 단계·경고", () => {
    expect(billDueDate("2026-11", "2026-12-01", "next_day", 10)).toBe("2026-12-10");
    expect(billDueDate("2026-11", "2026-12-01", "next_end", null)).toBe("2026-12-31");
    expect(billDueDate("2026-11", "2026-12-03", "month_end", null)).toBe("2026-12-03"); // 이미 지난 날이면 청구한 날
    expect(monthlyInvoiceDeadline("2026-12")).toBe("2027-01-10");
    expect(reachedSteps("checked")).toEqual(["intake"]);
    expect(reachedSteps("working")).toEqual(["intake", "working"]);
    expect(reachedSteps("delivered")).toEqual(["intake", "working", "ready", "delivered"]);
    expect(creditWarnings({ limit: 100, balance: 50, overdue: 0, overdueDays: 0 }, 60)[0]).toMatch(/한도/);
    expect(creditWarnings({ limit: null, balance: 50, overdue: 30, overdueDays: 4 }, 60)[0]).toMatch(/4일/);
  });
});

describe("업체 고객", () => {
  it("바로 등록: 사업자번호 검증, 개인정보 동의 대상 아님", async () => {
    await expect(createBusinessCustomer(db, ids.advisor, { name: "○○렌터카", phone: "02-123-4567", memo: "", ...biz({ bizNo: "123-45-67890" }) })).rejects.toThrow(/사업자등록번호/);
    await expect(createBusinessCustomer(db, ids.advisor, { name: "○○렌터카", phone: "", memo: "", ...biz({ payTerm: "prepay" }) })).rejects.toThrow(/결제 조건/);
    const id = await createBusinessCustomer(db, ids.advisor, { name: "○○렌터카", phone: "02-123-4567", memo: "", ...biz() });
    const [c] = await db.select().from(customer).where(eq(customer.id, id));
    expect(c).toMatchObject({ kind: "business", bizNo: "220-81-62517", payTerm: "next_day", payDay: 10, creditLimitWon: 1_000_000 });
    expect((await consentState(db, id)).required).toBe(true);
    await expect(createBusinessCustomer(db, ids.advisor, { name: "중복", phone: "", memo: "", ...biz() })).rejects.toThrow(/같은 사업자번호/);
  });
});

describe("외상 출고 → 청구서 → 입금", () => {
  it("업체만 외상, 받을 날 자동, 한도·연체 경고, 30일 독촉 대신 청구", async () => {
    const a = await readyBiz(550_000);
    // 개인 고객은 외상 불가
    await updateBusiness(db, ids.advisor, a.customerId, "person", biz());
    await expect(deliver(db, advisor(), a.roId, handover("credit"), now)).rejects.toThrow(/업체 고객만/);
    await updateBusiness(db, ids.advisor, a.customerId, "business", biz());
    await deliver(db, advisor(), a.roId, handover("credit"), now);
    const [st] = await db.select().from(repairStatement).where(eq(repairStatement.repairOrderId, a.roId));
    expect(st.payMethod).toBe("credit");
    expect(st.creditDueOn).toBe("2026-12-10"); // 익월 10일(목)

    const chk = await creditCheck(db, a.customerId, 600_000, now);
    expect(chk.balance).toBe(550_000);
    expect(chk.warnings[0]).toMatch(/한도/);
    // 30일 미수 독촉에서 빠짐
    const ar = (await customerReceivables(db, new Date("2026-12-20T01:00:00Z"))).find((r) => r.roId === a.roId)!;
    expect(ar.credit).toBe(true);
    expect((await myTodos(db, acct(), new Date("2026-12-20T01:00:00Z"))).some((t) => t.key === `ar-dun-${a.roId}`)).toBe(false);

    const [ro1] = await db.select().from(repairOrder).where(eq(repairOrder.id, a.roId));
    expect(ro1.status).toBe("delivered");
  });

  it("상품화 완료된 테크베이 차는 앱이 합격·출고까지(대표 2026-12-16 \"상품화 완료된 것은 출고된 것\")", async () => {
    const a = await readyBiz(330_000);
    const [ro] = await db.select().from(repairOrder).where(eq(repairOrder.id, a.roId));
    const [est] = await db.select({ id: estimate.id }).from(estimate).where(eq(estimate.repairOrderId, a.roId));
    // 상품화가 바깥에서 끝나 우리 앱은 검사 대기에 머문 차
    await db.update(repairOrder).set({ status: "inspecting" }).where(eq(repairOrder.id, a.roId));
    await db.insert(workOrder).values({ docNo: "WO-AUTO-1", repairOrderId: a.roId, estimateId: est.id, status: "done", mode: "parts" });
    const [po] = await db.insert(portalOrder).values({ customerId: a.customerId, platform: "techbay", extId: "auto1", consultationId: ro.consultationId, payload: { live: { status: "reception_completed" } } }).returning({ id: portalOrder.id });
    const { techbayAutoOutTick } = await import("@/modules/repair/techbay-auto-out");
    // 상품화 완료 전이면 그대로
    expect(await techbayAutoOutTick(db, now)).toBe(0);
    await db.update(portalOrder).set({ payload: { live: { status: "completed" } } }).where(eq(portalOrder.id, po.id));
    // 설정에서 끈 동안은 하지 않음(시험 DB는 간소화가 모두 꺼진 채)
    expect(await techbayAutoOutTick(db, now)).toBe(0);
    await db.insert(policySetting).values({ key: "simple.techbay_auto_out", value: 1, effectiveFrom: "2026-01-01", reason: "시험" });
    expect(await techbayAutoOutTick(db, now)).toBe(1);
    const [done] = await db.select().from(repairOrder).where(eq(repairOrder.id, a.roId));
    expect(done.status).toBe("delivered");
    const [st] = await db.select().from(repairStatement).where(eq(repairStatement.repairOrderId, a.roId));
    expect(st.payMethod).toBe("credit");
    expect(st.receiverName).toBe("테크베이(상품화 완료)");
    // 다시 돌려도 아무것도 안 함
    expect(await techbayAutoOutTick(db, now)).toBe(0);
  });

  it("청구서: 묶기·받을 날·세금계산서·입금 나눠 적기·통장 맞추기", async () => {
    const a = await readyBiz(330_000);
    await deliver(db, advisor(), a.roId, handover("credit"), now);
    // 12월 초 할 일: 청구서 만들기
    const dec2 = new Date("2026-12-02T01:00:00Z");
    expect((await myTodos(db, acct(), dec2)).some((t) => t.key.startsWith(`bill-make-${a.customerId}`))).toBe(true);
    const led = await creditLedger(db, a.customerId, dec2);
    expect(led.suggested).toHaveLength(1);
    await expect(createBill(db, advisor(), a.customerId, led.suggested, "", dec2)).rejects.toThrow(/회계 담당/);
    const b = await createBill(db, acct(), a.customerId, led.suggested, "입금 계좌 안내", dec2);
    expect(b.dueOn).toBe("2026-12-10");
    expect(b.total).toBe(330_000);
    await expect(createBill(db, acct(), a.customerId, led.suggested, "", dec2)).rejects.toThrow(/이미 청구서/);
    // 세금계산서 할 일 → 번호 적기
    expect((await myTodos(db, acct(), dec2)).some((t) => t.key === `bill-tax-${b.id}`)).toBe(true);
    await setBillInvoice(db, acct(), b.id, { no: "20261202-41000000-12345678", on: "2026-12-02" }, dec2);
    expect((await myTodos(db, acct(), dec2)).some((t) => t.key === `bill-tax-${b.id}`)).toBe(false);

    // 받을 날 지남 → 연체 할 일, 출고 경고
    const dec15 = new Date("2026-12-15T01:00:00Z");
    expect((await myTodos(db, owner(), dec15)).some((t) => t.key === `credit-late-${a.customerId}`)).toBe(true);
    expect((await creditCheck(db, a.customerId, 0, dec15)).warnings[0]).toMatch(/받을 날이 지난/);

    // 일부 입금(직접) + 나머지는 통장 입금에서
    await expect(recordBillPayment(db, tech(), b.id, { amountWon: 1, receivedOn: "2026-12-15", method: "transfer", payerName: "", note: "" }, dec15)).rejects.toThrow(/수납 권한/);
    await expect(recordBillPayment(db, acct(), b.id, { amountWon: 400_000, receivedOn: "2026-12-15", method: "transfer", payerName: "", note: "" }, dec15)).rejects.toThrow(/남은 금액/);
    await recordBillPayment(db, acct(), b.id, { amountWon: 100_000, receivedOn: "2026-12-15", method: "transfer", payerName: "", note: "" }, dec15);
    const [tx] = await db.insert(bankTx).values({ kind: "in", on: "2026-12-16", amountWon: 230_000, party: "홍길동", accountLabel: "기업 123", source: "manual", dedupeKey: "t1" }).returning();
    const cands = candidatesFor(tx as never, { used: new Set(), pays: [], exps: [], claims: [], ar: [], runs: [], pyb: [], sups: [], bills: [{ id: b.id, docNo: b.docNo, name: "홍길동", totalWon: 330_000, remain: 230_000, dueOn: b.dueOn }], today: "2026-12-16" } as never);
    expect(cands.some((c) => c.kind === "bill" && c.act === "bill")).toBe(true);
    const r = await billPayFromTx(db, acct(), tx.id, b.id, new Date("2026-12-16T01:00:00Z"));
    expect(r.remain).toBe(0);
    const v = await billView(db, b.id);
    expect(v.paid).toBe(330_000);
    expect(v.pays.every((p) => p.receiptKind === "tax_invoice" && p.billId === b.id)).toBe(true);
    const [linked] = await db.select().from(bankTx).where(eq(bankTx.id, tx.id));
    expect(linked.matchKind).toBe("bill");
    // 다 받으면 잔액 0, 연체 할 일 없음
    expect((await creditAccounts(db, dec15)).find((x) => x.c.id === a.customerId)?.balance).toBe(0);
    await expect(cancelBill(db, acct(), b.id, "잘못", dec15)).rejects.toThrow(/입금이 적힌/);
  });

  it("세금계산서: 청구로 할 일·홈택스 엑셀·홈택스 매출 엑셀로 승인번호 자동(대표 2026-12-05)", async () => {
    const a = await readyBiz(330_000);
    await deliver(db, advisor(), a.roId, handover("credit"), now);
    const dec2 = new Date("2026-12-02T01:00:00Z");
    const led = await creditLedger(db, a.customerId, dec2);
    const b = await createBill(db, acct(), a.customerId, led.suggested, "", dec2);
    // 할 일: 청구(입금 전), 늦어도 12-09 · 법정 12-10
    const [t] = (await invoiceTodos(db, acct(), "2026-12-02", dec2)).filter((x) => x.key === `bill-tax-${b.id}`);
    expect(t.what).toMatch(/청구/);
    expect(t.detail).toMatch(/2026-11-30.*2026-12-09.*2026-12-10/);
    expect((await invoiceTodos(db, acct(), "2026-12-11", dec2)).find((x) => x.key === `bill-tax-${b.id}`)?.when).toBe("late");
    expect(await invoiceTodos(db, tech(), "2026-12-02", dec2)).toEqual([]);
    // 필수 칸(대표자 성명·공급자)이 비면 막고 알림
    await expect(hometaxFile(db, acct(), [b.id], dec2)).rejects.toThrow(/공급받는자 성명/);
    await saveShopInfo(db, ids.owner, { name: "제이모터스", ceo: "허영태", bizNo: "1234567891", repairRegNo: "", address: "인천", phone: "" });
    await updateBusiness(db, ids.advisor, a.customerId, "business", biz({ ceoName: "박대표" }));
    const f = await hometaxFile(db, acct(), [b.id], dec2);
    const g = readSheet(new Uint8Array(f.buf), f.fileName);
    expect(g[6].slice(0, 3).map(String)).toEqual(["01", "20261130", "1234567891"]);
    expect(String(g[6][13])).toBe("박대표");
    expect(String(g[6][58])).toBe("02");
    await expect(hometaxFile(db, tech(), [b.id], dec2)).rejects.toThrow(/회계/);
    // 홈택스 매출 세금계산서 엑셀 → 승인번호가 청구서에 저절로
    await db.insert(bankTx).values({ kind: "tax_sale", on: "2026-11-30", amountWon: 330_000, supplyWon: 300_000, vatWon: 30_000, party: "업체", partyBizNo: "2208162517", approvalNo: "20261203-41000000-00000001", source: "file", dedupeKey: "ht1" });
    await runMatching(db, dec2);
    const v = await billView(db, b.id);
    expect(v.b.taxInvoiceNo).toBe("20261203-41000000-00000001");
    expect((await invoiceTodos(db, acct(), "2026-12-02", dec2)).some((x) => x.key === `bill-tax-${b.id}`)).toBe(false);
    // 연결을 풀면 번호도 빠짐, 다시 이으면 들어감
    const [ht] = await db.select().from(bankTx).where(eq(bankTx.dedupeKey, "ht1"));
    expect(ht.matchKind).toBe("bill_tax");
    await unlinkTx(db, acct(), ht.id);
    expect((await billView(db, b.id)).b.taxInvoiceNo).toBeNull();
    await linkTx(db, acct(), ht.id, "bill_tax", b.id, "0", dec2);
    expect((await billView(db, b.id)).b.taxInvoiceNo).toBe("20261203-41000000-00000001");
  });

  it("청구서 취소하면 다시 청구 안 함으로", async () => {
    const a = await readyBiz(110_000);
    await deliver(db, advisor(), a.roId, handover("credit"), now);
    const b = await createBill(db, acct(), a.customerId, (await creditLedger(db, a.customerId, now)).lines.map((l) => l.statementId), "", now);
    await cancelBill(db, acct(), b.id, "다시 묶음", now);
    const led = await creditLedger(db, a.customerId, now);
    expect(led.lines[0].billId).toBeNull();
    expect(led.summary.unbilled).toBe(110_000);
  });
});

describe("업체 주문 앱(테크베이)", () => {
  /** 테크베이 API 흉내: 인증번호 → 로그인(쿠키) → 입고완료 목록 → 상세 */
  function fakeTechbay(extra = false) {
    const calls: string[] = [];
    const f = (async (url: string, init?: RequestInit) => {
      const u = String(url);
      calls.push(`${init?.method ?? "GET"} ${u.replace("https://car-purchase-api.prnd.co.kr/reconditioning", "")}`);
      const json = (body: unknown, headers: Record<string, string> = {}, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
      if (u.endsWith("/phone_number_verifications/request/")) return json({ hash_id: "h1" });
      if (u.endsWith("/login/")) return json({ reconditioning_shop_name: "외관수리" }, { "Set-Cookie": "sessionid=abc; Path=/" });
      if (u.includes("/reconditioning_orders/?")) return json({ results: extra ? [{ hash_id: "ord3" }] : [{ hash_id: "ord1", requested_at: "2026-11-09T10:00:00" }, { hash_id: "ord2" }], next: null });
      // RO-2612-0005 와 같은 표기(대표 질문 2026-12-01): 조=조수석, 도색만 요청
      if (u.includes("/reconditioning_orders/ord3/"))
        return json({ car: { car_number: "26허7952", model_part_name: "현대 싼타페 (MX5) (23년~현재)", year: 2024, mileage: 9000, exterior_description: "회색" }, groups: [{ type_display: "판금/도색", items: [{ content: "조 앞 범퍼 측면 긁힘 - 부분도색" }, { content: "조 앞 휀다 가니시 긁힘 다수 - 도색" }, { content: "운 뒤 도어 찍힘 - 판금" }] }], memo: "12/02 (수) 까지 필히 반납 부탁드립니다. <휴일 반납 시> 빈 구역에 주차해주세요. 1. 결과보고서 > 반납 위치 변경 2. 구역 선택 (예: [M2] A구역)" });
      if (u.includes("/reconditioning_orders/ord1/"))
        return json({ status: "reception_completed", requested_at: "2026-11-09T10:00:00+09:00", reception_completed_at: "2026-11-10T09:30:00+09:00", car: { car_number: "34나 5678", model_part_name: "현대 디 올 뉴 그랜저 (GN7) (22년~현재)", year: 2023, mileage: 21000, vin: "KMHL141CBPA123456", fuel: "gasoline", initial_registration_date: "2022-12-20 00:00:00", exterior_description: "크리미 화이트 펄(WC9)", exterior_color_codes: ["#f1efe6"] }, groups: [{ type_display: "외판", items: [{ content: "앞범퍼 도색", files: [{ id: 501, type: "image", image_url: "https://prnd-car-purchase.s3.ap-northeast-2.amazonaws.com/media/a.JPEG", video_url: null, thumbnail_image_url: null }] }, { content: "운전석 문 덴트" }] }], memo: "광택 포함" });
      if (u.startsWith("https://prnd-car-purchase.s3.")) return new Response(PNG, { status: 200, headers: { "Content-Type": "image/png" } });
      if (u.includes("/reconditioning_orders/ord2/")) return json({ car: { car_number: "" }, groups: [] });
      return json({}, {}, 404);
    }) as unknown as typeof fetch;
    return { f, calls };
  }

  it("인증번호 로그인 → 주문 읽기 → 상담 만들기 → 진행 상태 등록할 일", async () => {
    const tb = fakeTechbay();
    await expect(techbayRequestCode(db, tech(), "010-1234-5678", tb.f)).rejects.toThrow(/대표·공장장·상담원/);
    await techbayRequestCode(db, advisor(), "010-1234-5678", tb.f);
    expect((await techbayStatus(db)).waitingCode).toBe(true);
    await techbayLogin(db, advisor(), "123456", tb.f, now);
    const st = await techbayStatus(db);
    expect(st).toMatchObject({ connected: true, shop: "외관수리", phone: "010-1234-5678", savedPhone: "010-1234-5678" });

    const cid = await createBusinessCustomer(db, ids.advisor, { name: "헤이딜러 상품화", phone: "", memo: "", ...biz({ portal: "techbay" }) });
    const list = await techbayOrders(db, advisor(), tb.f);
    expect(list.rows.map((r) => r.hashId)).toEqual(["ord1", "ord2"]);
    expect(list.rows[0]).toMatchObject({ plateNo: "34나5678", make: "현대", model: "디 올 뉴 그랜저 (GN7)", year: 2023 });

    const made = await importTechbayOrders(db, advisor(), cid, ["ord1"], tb.f, now);
    expect(made).toHaveLength(1);
    const [cs] = await db.select().from(consultation).where(eq(consultation.id, made[0].consultId));
    expect(cs.channel).toBe("partner");
    expect(cs.needs).toMatch(/앞범퍼 도색/);
    expect(cs.needs).toMatch(/광택 포함/);
    // 부위·예비 판단은 비우고(입고 전 확인에서 채움), 기타 요구만으로 넘어온다(2026-12-01)
    expect(cs.damageParts).toBeNull();
    expect(cs.methods).toEqual([]);
    // 외장 색의 괄호 안 코드가 차량 색상 코드로 들어간다(대표 결정 2026-12-04)
    expect(cs.needs).toMatch(/외장: 크리미 화이트 펄\(WC9\)/);
    expect(made[0].color).toEqual({ kind: "filled", code: "WC9" });
    expect((await vehicleById(db, cs.vehicleId!))?.colorCode).toBe("WC9");
    // 상품화 차량 정보 → 차량 정보 빈 칸(대표 2026-12-15): 최초 등록일·연료·색 이름·색 값
    expect(await vehicleById(db, cs.vehicleId!)).toMatchObject({ registeredOn: "2022-12-20", fuel: "휘발유", colorName: "크리미 화이트 펄", colorHex: ["#F1EFE6"], vin: "KMHL141CBPA123456", mileage: 21000 });
    // 요청 사진(대표 2026-12-16): 불러올 때 받아 두고 요청 줄마다 보인다
    const [poA] = await db.select().from(portalOrder).where(eq(portalOrder.consultationId, cs.id));
    expect(reqPhotosOf(poA.payload)).toMatchObject([{ content: "앞범퍼 도색", shots: [{ video: false }] }]);
    expect((poA.payload as { reqMediaAt?: string }).reqMediaAt).toBeTruthy();
    // 지난 차 채우기: 이미 채운 주문은 다시 읽지 않고, 예전 주문(carFill 없음)은 상품화를 다시 읽어 빈 칸만 채움
    expect(await carFillTargets(db)).toHaveLength(0);
    const [po0] = await db.select().from(portalOrder).where(eq(portalOrder.consultationId, cs.id));
    await db.update(portalOrder).set({ payload: { ...(po0.payload as object), carFill: undefined } }).where(eq(portalOrder.id, po0.id));
    await db.update(vehicle).set({ registeredOn: null, fuel: "디젤", mileage: 30000 }).where(eq(vehicle.id, cs.vehicleId!));
    await db.update(vehicleColor).set({ hex: null }).where(eq(vehicleColor.id, (await vehicleById(db, cs.vehicleId!))!.colorId!));
    expect(await carFillTargets(db)).toHaveLength(1);
    await carFillTick(db, new Date(now.getTime() + 60 * 60_000), tb.f);
    expect(await vehicleById(db, cs.vehicleId!)).toMatchObject({ registeredOn: "2022-12-20", colorHex: ["#F1EFE6"], fuel: "디젤", mileage: 30000 });
    expect(await carFillTargets(db)).toHaveLength(0);
    // 이미 불러온 주문은 다시 안 보임
    expect((await techbayOrders(db, advisor(), tb.f)).rows.map((r) => r.hashId)).toEqual(["ord2"]);
    await expect(importTechbayOrders(db, advisor(), cid, ["ord1"], tb.f, now)).resolves.toHaveLength(0);

    // 입고 전에는 등록할 일 없음 → 수리 건 생기면 '입고' 등록할 일
    let v = (await portalOrderView(db, { consultationId: cs.id }))!;
    expect(v.todo).toEqual([]);
    const { startRepair, seedDiagnosis } = await import("@/modules/repair/service");
    const { confirmTechbayCheck, techbayCheckView } = await import("@/modules/partner/techbay-check");
    // 테크베이 주문은 작업 내용을 줄마다 확인해야 입고된다(2026-11-22)
    await expect(startRepair(db, ids.advisor, cs.id, now)).rejects.toThrow(/줄마다 확인/);
    const view = (await techbayCheckView(db, cs.id))!;
    expect(view.lines.map((l) => l.status)).toEqual(["ok", "check"]);
    await expect(confirmTechbayCheck(db, advisor(), cs.id, {}, [], now)).rejects.toThrow(/2번/);
    expect(await confirmTechbayCheck(db, advisor(), cs.id, { 2: { asPartial: true } }, [], now)).toMatchObject({ total: 2, damage: 2, other: 0 });
    const [cs2] = await db.select().from(consultation).where(eq(consultation.id, cs.id));
    expect(cs2.damageZones.map((z) => z.part)).toEqual(["f_bumper", "l_f_door"]);
    expect(cs2.damageParts).toMatch(/① 앞범퍼 긁힘/);
    expect(cs2.methods).toContain("판금·도장");
    const { id: roId } = await startRepair(db, ids.advisor, cs.id, now);
    // 진단 줄: 요청 한 줄마다
    expect(await seedDiagnosis(db, ids.advisor, roId)).toBe(2);
    v = (await portalOrderView(db, { consultationId: cs.id }))!;
    expect(v.ro?.id).toBe(roId);
    // 입고완료에서 불러온 테크베이 건은 그쪽이 이미 입고완료라 할 일이 없다(대표 결정 2026-12-03 '단추 없애고 상태만')
    expect(v.todo).toEqual([]);
    expect((await myTodos(db, advisor(), now)).some((t) => t.key === `portal-${v.o.id}-intake`)).toBe(false);
    await expect(markPortalStep(db, advisor(), v.o.id, "working", "", now)).rejects.toThrow(/아직/);
    await markPortalStep(db, advisor(), v.o.id, "intake", "", now, tb.f);
    await expect(markPortalStep(db, advisor(), v.o.id, "intake", "", now)).rejects.toThrow(/이미/);
    expect((await portalOrderView(db, { orderId: v.o.id }))!.todo).toEqual([]);
    const [po] = await db.select().from(portalOrder).where(eq(portalOrder.id, v.o.id));
    expect(po.posted[0]).toMatchObject({ step: "intake", by: ids.advisor });
    // 누를 때 테크베이에 로그인돼 있으면 그쪽 상태·입고완료 시각을 읽어 같이 남긴다(대표 2026-12-02)
    expect(po.posted[0].ext).toMatchObject({ status: "reception_completed", label: "입고완료", at: "2026-11-10T09:30:00+09:00" });
    // 세션 쿠키는 암호화해 보관
    const raw = JSON.stringify((await db.select().from(appConfig)).map((r) => r.data));
    expect(raw).not.toContain("sessionid=abc");
    expect(raw).not.toContain('"abc"');
  });

  it("상품화접수 불러오기 → 상담 → 입고 시작 때 상품화 앱에도 입고완료(대표 지시 2026-12-02)", async () => {
    const calls: string[] = [];
    let state = "requested";
    let failPost = true;
    const f = (async (url: string, init?: RequestInit) => {
      const u = String(url).replace("https://car-purchase-api.prnd.co.kr/reconditioning", "");
      const m = init?.method ?? "GET";
      calls.push(`${m} ${u}${init?.body ? ` ${init.body}` : ""}`);
      const json = (body: unknown, headers: Record<string, string> = {}, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
      if (u.endsWith("/phone_number_verifications/request/")) return json({ hash_id: "h1" });
      if (u.endsWith("/login/")) return json({ reconditioning_shop_name: "외관수리" }, { "Set-Cookie": ["sessionid=abc; Path=/", "csrftoken=tok; Path=/"].join(", ") });
      if (u.startsWith("/reconditioning_orders/?status=requested")) return json({ results: state === "completed" ? [] : [{ hash_id: "rq1", requested_at: "2026-11-09T10:00:00" }], next: null });
      if (u.startsWith("/reconditioning_orders/?")) return json({ results: [], next: null });
      if (u === "/reconditioning_orders/rq1/complete_reception/" && m === "POST") {
        if (failPost) return json({ toast: { message: "잠시 뒤 다시 시도해 주세요" } }, {}, 400);
        state = "reception_completed";
        return json({});
      }
      if (u === "/reconditioning_orders/rq1/") return json({ status: state, revision: 7, car: { car_number: "12가3456", model_part_name: "기아 K5 (DL3) (19년~현재)", year: 2022 }, groups: [], memo: "" });
      return json({}, {}, 404);
    }) as unknown as typeof fetch;
    await techbayRequestCode(db, advisor(), "010-1234-5678", f);
    await techbayLogin(db, advisor(), "123456", f, now);
    const cid = await createBusinessCustomer(db, ids.advisor, { name: "피알앤디", phone: "", memo: "", ...biz({ portal: "techbay" }) });
    // 현행 목록(입고완료)에는 없고, 상품화접수 목록에만 보인다
    expect((await techbayOrders(db, advisor(), f)).rows).toEqual([]);
    expect((await techbayOrders(db, advisor(), f, "requested")).rows.map((r) => r.hashId)).toEqual(["rq1"]);
    expect(await techbayWaitingCount(db, advisor(), f)).toEqual({ total: 1, fresh: 1, notStarted: 0, missed: 0 });
    const [made] = await importTechbayOrders(db, advisor(), cid, ["rq1"], f, now, "requested");
    expect(await techbayWaitingCount(db, advisor(), f)).toEqual({ total: 1, fresh: 0, notStarted: 1, missed: 0 });
    let v = (await portalOrderView(db, { consultationId: made.consultId }))!;
    expect(v.autoIntake).toBe(true);
    // 입고 전에는 보낼 것 없음
    expect(await syncTechbayReception(db, advisor(), { consultationId: made.consultId }, f, now)).toBeNull();
    const { startRepair } = await import("@/modules/repair/service");
    await startRepair(db, ids.advisor, made.consultId, now);
    // 그쪽이 거절하면: 입고는 그대로, 이유를 돌려주고 등록은 안 남김
    const bad = await syncTechbayReception(db, advisor(), { consultationId: made.consultId }, f, now);
    expect(bad).toEqual({ ok: false, message: "잠시 뒤 다시 시도해 주세요" });
    v = (await portalOrderView(db, { consultationId: made.consultId }))!;
    expect(v.todo).toEqual(["intake"]);
    // 다시 보내기
    failPost = false;
    expect(await syncTechbayReception(db, advisor(), { orderId: v.o.id }, f, now)).toEqual({ ok: true, sent: true, label: "입고완료" });
    const post = calls.filter((c) => c.startsWith("POST /reconditioning_orders/"));
    expect(post).toEqual(['POST /reconditioning_orders/rq1/complete_reception/ {"revision":7}', 'POST /reconditioning_orders/rq1/complete_reception/ {"revision":7}']);
    v = (await portalOrderView(db, { consultationId: made.consultId }))!;
    expect(v.todo).toEqual([]);
    expect(v.posted[0]).toMatchObject({ step: "intake", auto: true, ext: { status: "reception_completed" } });
    // 한 번 등록되면 다시 보내지 않는다
    expect(await syncTechbayReception(db, advisor(), { orderId: v.o.id }, f, now)).toBeNull();
    expect(calls.filter((c) => c.startsWith("POST /reconditioning_orders/"))).toHaveLength(2);
    // 목록 갱신(대표 2026-12-04): 탭 번호로 맞추고, 두 탭에 없으면 상세를 읽어 상품화완료를 남긴다. 상품화완료는 다시 읽지 않는다
    expect(await techbayRefreshStates(db, advisor(), f, now)).toEqual({ at: now.toISOString(), changed: 1 });
    expect(liveOf((await portalOrderView(db, { orderId: v.o.id }))!.o)).toMatchObject({ status: "requested" });
    state = "completed";
    expect(await techbayRefreshStates(db, advisor(), f, now)).toMatchObject({ changed: 1 });
    expect(liveOf((await portalOrderView(db, { orderId: v.o.id }))!.o)).toMatchObject({ status: "completed" });
    const reads = calls.filter((c) => c === "GET /reconditioning_orders/rq1/").length;
    expect(await techbayRefreshStates(db, advisor(), f, now)).toMatchObject({ changed: 0 });
    expect(calls.filter((c) => c === "GET /reconditioning_orders/rq1/").length).toBe(reads);
  });

  it("작업 보드 결과보고서 창에서 상품화 완료(대표 2026-12-11): 검사·권한·보낸 몸통·바로 잠김", async () => {
    const calls: string[] = [];
    let state = "requested";
    // 입고 전 줄 확인을 건너뛰려고 요청 항목은 입고 뒤에 보인다(상품화 완료 검사만 보는 시험)
    let shown = false;
    let item: Record<string, unknown> = { hash_id: "it1", content: "앞범퍼 도색", result: null, result_memo: null, result_media_files: [] };
    const f = (async (url: string, init?: RequestInit) => {
      const u = String(url).replace("https://car-purchase-api.prnd.co.kr/reconditioning", "");
      const m = init?.method ?? "GET";
      calls.push(`${m} ${u}${init?.body ? ` ${init.body}` : ""}`);
      const json = (body: unknown, headers: Record<string, string> = {}, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
      if (u.endsWith("/phone_number_verifications/request/")) return json({ hash_id: "h1" });
      if (u.endsWith("/login/")) return json({ reconditioning_shop_name: "외관수리" }, { "Set-Cookie": ["sessionid=abc; Path=/", "csrftoken=tok; Path=/"].join(", ") });
      if (u.startsWith("/reconditioning_orders/?status=requested")) return json({ results: state === "requested" ? [{ hash_id: "rq1", requested_at: "2026-11-09T10:00:00" }] : [], next: null });
      if (u.startsWith("/reconditioning_orders/?")) return json({ results: [], next: null });
      if (u === "/reconditioning_orders/rq1/complete_reception/" && m === "POST") {
        state = "reception_completed";
        return json({});
      }
      if (u === "/reconditioning_orders/rq1/complete/" && m === "POST") {
        state = "completed";
        return json({});
      }
      if (u === "/reconditioning_orders/rq1/") return json({ status: state, revision: 9, car: { car_number: "12가3456", model_part_name: "기아 K5 (DL3) (19년~현재)", year: 2022 }, groups: shown ? [{ items: [item] }] : [], memo: "" });
      return json({}, {}, 404);
    }) as unknown as typeof fetch;
    await techbayRequestCode(db, advisor(), "010-1234-5678", f);
    await techbayLogin(db, advisor(), "123456", f, now);
    const cid = await createBusinessCustomer(db, ids.advisor, { name: "피알앤디", phone: "", memo: "", ...biz({ portal: "techbay" }) });
    const [made] = await importTechbayOrders(db, advisor(), cid, ["rq1"], f, now, "requested");
    const { startRepair } = await import("@/modules/repair/service");
    await startRepair(db, ids.advisor, made.consultId, now);
    await syncTechbayReception(db, advisor(), { consultationId: made.consultId }, f, now);
    expect(state).toBe("reception_completed");
    shown = true;
    const [ro] = await db.select({ id: repairOrder.id }).from(repairOrder).where(eq(repairOrder.consultationId, made.consultId));
    const { spComplete, spCompleteCheck } = await import("@/modules/repair/techbay-complete");
    const { reportLock, loadWorkReport } = await import("@/modules/repair/work-report");
    // 설정에 체크 안 된 사람(작업자)은 못 누름
    await expect(spCompleteCheck(db, tech(), ro.id, f)).rejects.toThrow(/상품화 완료 누르기/);
    // 결과 안 고른 항목 → 막음
    let c = await spCompleteCheck(db, owner(), ro.id, f);
    expect(c.blockers.join()).toMatch(/결과를 안 고른 항목 1개: 앞범퍼 도색/);
    await expect(spComplete(db, owner(), ro.id, f, now)).rejects.toThrow(/보내지 않았습니다/);
    // 결과는 골랐는데 사진 없음 → 막음
    item = { ...item, result: "completed" };
    c = await spCompleteCheck(db, owner(), ro.id, f);
    expect(c.blockers.join()).toMatch(/사진·동영상이 없는 항목 1개/);
    // 사진까지 있으면 통과
    item = { ...item, result_memo: "끝", result_media_files: [{ id: 501 }] };
    c = await spCompleteCheck(db, owner(), ro.id, f);
    expect(c.blockers).toEqual([]);
    expect((await loadWorkReport(db, ro.id)).spDone).toBe(false);
    // 앞 공정 기준(대표 2026-12-14 "상품화 완료에도"): 시작도 안 한 칸은 막고, 작업 중 칸은 '대신 끝내고 상품화 완료'
    const [est] = await db.insert(estimate).values({ docNo: "ES-SP-1", repairOrderId: ro.id, kind: "general" }).returning({ id: estimate.id });
    const [wo] = await db.insert(workOrder).values({ docNo: "WO-SP-1", repairOrderId: ro.id, estimateId: est.id, status: "working", mode: "parts" }).returning({ id: workOrder.id });
    const [idle] = await db.insert(workStep).values({ workOrderId: wo.id, seq: 1, process: "sheet", part: "앞범퍼" }).returning({ id: workStep.id });
    const [busy] = await db.insert(workStep).values({ workOrderId: wo.id, seq: 2, process: "paint", part: "앞범퍼", assignee: ids.tech1, startedAt: now, startedBy: ids.tech1, photos: ["report/x.jpg"] }).returning({ id: workStep.id });
    c = await spCompleteCheck(db, owner(), ro.id, f);
    expect(c.blockers.join()).toMatch(/시작도 안 한 작업 1개\(앞범퍼 판금/);
    await db.delete(workStep).where(eq(workStep.id, idle.id));
    c = await spCompleteCheck(db, owner(), ro.id, f);
    expect(c.blockers).toEqual([]);
    expect(c.finish).toEqual(["앞범퍼 조색/도장"]);
    expect(c.warns.join()).toMatch(/원래 작업자 이름으로 대신 끝냅니다/);
    await expect(spComplete(db, owner(), ro.id, f, now)).rejects.toThrow(/대신 끝내고 상품화 완료/);
    expect(await spComplete(db, owner(), ro.id, f, now, { finish: true })).toEqual({ sent: true, finished: ["조색/도장"] });
    const [after] = await db.select({ endedAt: workStep.endedAt, assignee: workStep.assignee }).from(workStep).where(eq(workStep.id, busy.id));
    expect(after.endedAt).not.toBeNull();
    expect(after.assignee).toBe(ids.tech1);
    // 상품화 앱 단추와 같은 몸통: revision + groups(지금 값 그대로)
    expect(calls.filter((x) => x.startsWith("POST /reconditioning_orders/rq1/complete/"))).toEqual([
      'POST /reconditioning_orders/rq1/complete/ {"revision":9,"groups":[{"items":[{"hash_id":"it1","result":"completed","result_memo":"끝","result_media_file_ids":[501]}]}]}',
    ]);
    // 우리 앱에도 바로 상품화 완료 → 결과보고서 잠김, 작업 보드 표시
    expect(await reportLock(db, ro.id)).toMatch(/상품화 완료/);
    expect((await loadWorkReport(db, ro.id)).spDone).toBe(true);
    // 상품화 완료된 차는 공정 칸을 누르지 못함(대표 2026-12-16 "기능 비활성")
    const { mustNotSpDone, reopenCells } = await import("@/modules/repair/work");
    await expect(mustNotSpDone(db, wo.id)).rejects.toThrow(/상품화 완료된 차라 공정 칸을 바꿀 수 없습니다/);
    await expect(reopenCells(db, owner(), wo.id, [busy.id], now)).rejects.toThrow(/상품화 완료/);
    // 다시 눌러도 보내지 않음
    expect(await spComplete(db, owner(), ro.id, f, now)).toEqual({ sent: false, finished: [] });
    expect(calls.filter((x) => x.startsWith("POST /reconditioning_orders/rq1/complete/"))).toHaveLength(1);
  });

  it("놓친 건: 상품화 앱에서 먼저 입고완료된 건도 같은 단추로 함께 읽고, 기준일·빼 두기·감시 알림(대표 2026-12-03)", async () => {
    // '상품화 접수 새로 들어옴'은 처음 값 '만들지 않을 알림'(대표 2026-12-16, 메뉴 숫자로 봄). 묶어 알리는 모양을 보려고 켠다
    await saveNotifyBasis(db, { id: ids.owner, roles: ["owner"] }, { offWords: [] }, "시험: 새로 들어옴 알림 켬");
    const reqList = [{ hash_id: "rq1", requested_at: "2026-11-09T10:00:00", car: { car_number: "12가3456" } }];
    const doneList = [
      { hash_id: "old1", requested_at: "2026-10-01T10:00:00", car: { car_number: "11가1111" } },
      { hash_id: "late1", requested_at: "2026-11-09T09:00:00", car: { car_number: "22나 2222" } },
      { hash_id: "late2", requested_at: "2026-11-09T11:00:00", car: { car_number: "33다3333" } },
    ];
    const posts: string[] = [];
    const f = (async (url: string, init?: RequestInit) => {
      const u = String(url).replace("https://car-purchase-api.prnd.co.kr/reconditioning", "");
      const json = (body: unknown, headers: Record<string, string> = {}, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
      if (u.endsWith("/phone_number_verifications/request/")) return json({ hash_id: "h1" });
      if (u.endsWith("/login/")) return json({ reconditioning_shop_name: "외관수리" }, { "Set-Cookie": ["sessionid=abc; Path=/", "csrftoken=tok; Path=/"].join(", ") });
      if ((init?.method ?? "GET") === "POST") posts.push(u);
      if (u.startsWith("/reconditioning_orders/?status=requested")) return json({ results: reqList, next: null });
      if (u.startsWith("/reconditioning_orders/?status=reception_completed")) return json({ results: doneList, next: null });
      const m = /^\/reconditioning_orders\/(\w+)\/$/.exec(u);
      if (m) return json({ status: m[1] === "rq1" ? "requested" : "reception_completed", revision: 1, car: { car_number: "12가3456", model_part_name: "기아 K5 (DL3) (19년~현재)" }, groups: [], memo: "" });
      return json({ results: [], next: null });
    }) as unknown as typeof fetch;
    await techbayRequestCode(db, advisor(), "010-1234-5678", f);
    await techbayLogin(db, advisor(), "123456", f, now);
    const cid = await createBusinessCustomer(db, ids.advisor, { name: "피알앤디", phone: "", memo: "", ...biz({ portal: "techbay" }) });
    // 아직 하나도 안 불러왔으면 입고완료 목록은 모두 이 앱 전 차로 보고 세지 않는다
    expect((await techbayMissedInfo(db)).since).toBeNull();
    let r = await techbayIntakeOrders(db, advisor(), f);
    expect(r.requested.map((x) => x.hashId)).toEqual(["rq1"]);
    expect(r.missed).toEqual([]);
    // 기준일을 정하면 그 뒤 요청만 놓친 건
    await expect(techbayMissedSettings(db, advisor(), { since: "11/01" })).rejects.toThrow(/2026-12-01/);
    await techbayMissedSettings(db, advisor(), { since: "2026-11-01" });
    r = await techbayIntakeOrders(db, advisor(), f);
    expect(r.missed.map((x) => x.hashId).sort()).toEqual(["late1", "late2"]);
    expect(await techbayWaitingCount(db, advisor(), f)).toEqual({ total: 1, fresh: 1, notStarted: 0, missed: 2 });
    // 놓친 건 하나는 불러오지 않음으로 빼고, 하나는 상담으로
    await techbaySkipMissed(db, advisor(), ["late2"]);
    expect((await techbayMissedInfo(db)).skipped).toBe(1);
    const [made] = await importTechbayOrders(db, advisor(), cid, ["late1"], f, now, "reception_completed");
    expect(await techbayWaitingCount(db, advisor(), f)).toEqual({ total: 1, fresh: 1, notStarted: 0, missed: 0 });
    // 놓친 건은 입고 시작 때 입고완료를 다시 보내지 않는다
    const v = (await portalOrderView(db, { consultationId: made.consultId }))!;
    expect(v.autoIntake).toBe(false);
    const { startRepair } = await import("@/modules/repair/service");
    await startRepair(db, ids.advisor, made.consultId, now);
    expect(await syncTechbayReception(db, advisor(), { consultationId: made.consultId }, f, now)).toBeNull();
    expect((await portalOrderView(db, { consultationId: made.consultId }))!.todo).toEqual([]);
    expect(posts).toEqual([]);
    // 빼 둔 건 되살리기
    await techbayMissedSettings(db, advisor(), { since: "2026-11-01", unskip: true });
    expect((await techbayIntakeOrders(db, advisor(), f)).missed.map((x) => x.hashId)).toEqual(["late2"]);
    // 감시: 상품화접수와 놓친 건을 따로 알린다
    await techbayWatchSettings(db, advisor(), { on: true, roles: ["advisor"], from: "08:00", to: "20:00", every: 5 });
    expect(await techbayWatchTick(db, now, f)).toMatchObject({ ran: true, why: "ok", fresh: 2, neu: 2 });
    const titles = (await db.select().from(notification).where(eq(notification.userId, ids.advisor))).map((n) => n.title).filter((t) => t.includes("테크베이")).sort();
    expect(titles).toEqual(["테크베이 놓친 건 1건(상품화 앱에서 먼저 입고완료): 33다3333", "테크베이 상품화 접수 1건 새로 들어옴: 12가3456"]);
    expect(await techbayWatchBadge(db)).toBe(2);
    await techbaySkipMissed(db, advisor(), ["late2"]);
    expect(await techbayWatchBadge(db)).toBe(1);
  });

  it("상품화 앱에서만 끝난 주문은 주문 기록으로 남기고 알림, 탭 숫자는 한도 없이(대표 2026-12-15 \"수량을 맞출 것\")", async () => {
    const completed = [
      { hash_id: "in1", requested_at: "2026-11-08 10:00:00", completed_at: "2026-11-09 10:00:00", car: { car_number: "12가3456" } },
      { hash_id: "out1", requested_at: "2026-11-03 13:38:19", completed_at: "2026-11-03 14:05:40", car: { car_number: "366머9629" } },
    ];
    const f = (async (url: string) => {
      const u = String(url).replace("https://car-purchase-api.prnd.co.kr/reconditioning", "");
      const json = (body: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json", ...headers } });
      if (u.endsWith("/phone_number_verifications/request/")) return json({ hash_id: "h1" });
      if (u.endsWith("/login/")) return json({ reconditioning_shop_name: "외관수리" }, { "Set-Cookie": ["sessionid=abc; Path=/", "csrftoken=tok; Path=/"].join(", ") });
      if (u.startsWith("/reconditioning_orders/?status=completed")) return json(u.includes("page=1") ? completed : []);
      if (u.startsWith("/reconditioning_orders/?status=")) return json({ results: [], next: null });
      const m = /^\/reconditioning_orders\/(\w+)\/$/.exec(u);
      if (m)
        return json({
          status: "completed",
          revision: 3,
          requested_at: "2026-11-03 13:38:19",
          car: { car_number: m[1] === "out1" ? "366머9629" : "12가3456", model_part_name: "르노코리아(삼성) 더 뉴 QM6 (19년~현재)" },
          groups: [{ type: "repair", items: [{ hash_id: "it1", content: "상단 라디에이터그릴 플라스틱 깨짐", result: "impossible", result_memo: "부품 수급불가" }] }],
          memo: "",
        });
      return json({ results: [], next: null });
    }) as unknown as typeof fetch;
    await techbayRequestCode(db, advisor(), "010-1234-5678", f);
    await techbayLogin(db, advisor(), "123456", f, now);
    const cid = await createBusinessCustomer(db, ids.advisor, { name: "피알앤디", phone: "", memo: "", ...biz({ portal: "techbay" }) });
    // 우리 앱에 이미 있는 주문 하나
    await db.insert(portalOrder).values({ customerId: cid, platform: "techbay", extId: "in1", extNo: "in1", plateNo: "12가3456", payload: { live: { status: "completed", label: "상품화 완료", at: now.toISOString() } } });
    await techbayRefreshStates(db, advisor(), f, now, true);
    const rows = await db.select().from(portalOrder).where(eq(portalOrder.extId, "out1"));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ customerId: cid, plateNo: "366머9629" });
    const pl = rows[0].payload as { outside?: { reason: string }; live?: { status: string } };
    expect(pl.outside?.reason).toBe("상단 라디에이터그릴 플라스틱 깨짐 → 작업불가(부품 수급불가)");
    expect(pl.live?.status).toBe("completed");
    // 접수 건은 모두 기록·통계에(대표 2026-12-15): 상담·수리 건을 주문 날짜로 만들고 수리 없이 출고
    expect(rows[0].consultationId).not.toBeNull();
    const [ro] = await db.select().from(repairOrder).where(eq(repairOrder.consultationId, rows[0].consultationId!));
    expect(ro.status).toBe("cancelled");
    expect(ro.noRepair?.reason).toBe("상품화 앱에서만 완료(작업불가 등)");
    expect(ro.createdAt.toISOString()).toBe("2026-11-03T04:38:19.000Z");
    expect(ro.docNo).toMatch(/^RO-2611-/);
    const titles = (await db.select().from(notification).where(eq(notification.userId, ids.owner))).map((n) => n.title);
    expect(titles.some((t) => t.startsWith("상품화 앱에서만 완료된 주문을 수리 건으로 남김: 366머9629"))).toBe(true);
    // 다시 읽어도 두 번 넣지 않음
    await techbayRefreshStates(db, advisor(), f, now, true);
    expect(await db.select().from(portalOrder).where(eq(portalOrder.extId, "out1"))).toHaveLength(1);
    // 목록은 한도 없이, 줄마다 업체 이름
    const { portalOrders } = await import("@/modules/partner/service");
    const list = await portalOrders(db);
    expect(list.map((v) => v.o.extId).sort()).toEqual(["in1", "out1"]);
    expect(list.every((v) => v.customerName === "피알앤디")).toBe(true);
    expect(list.find((v) => v.o.extId === "out1")?.ro?.docNo).toBe(ro.docNo);
    expect((await portalOrders(db, 1)).length).toBe(1);
    // 상품화 완료 구분(대표 2026-12-15): 상품화 앱에서만 끝난 주문 = 수리 없이 출고, 수리 건 없는 다른 주문 = 출고 전
    const { portalDoneKinds } = await import("@/modules/partner/service");
    const kinds = await portalDoneKinds(db, list);
    expect(kinds.get(list.find((v) => v.o.extId === "out1")!.o.id)).toMatchObject({ kind: "norepair", outAt: "2026-11-03T05:05:40.000Z" });
    expect(kinds.get(list.find((v) => v.o.extId === "in1")!.o.id)).toMatchObject({ kind: "wait", outAt: null });
  });

  it("상품화 접수 감시: 감시 시간에만 읽고, 새 주문을 묶어 알리고, 메뉴 숫자·로그인 끊김 '!'(대표 2026-12-03)", async () => {
    // '상품화 접수 새로 들어옴'은 처음 값 '만들지 않을 알림'(대표 2026-12-16, 메뉴 숫자로 봄). 묶어 알리는 모양을 보려고 켠다
    await saveNotifyBasis(db, { id: ids.owner, roles: ["owner"] }, { offWords: [] }, "시험: 새로 들어옴 알림 켬");
    let list = [{ hash_id: "rq1", car: { car_number: "12가 3456" } }, { hash_id: "rq2", car: { car_number: "34나5678" } }];
    let out = false;
    let reads = 0;
    const f = (async (url: string) => {
      const u = String(url).replace("https://car-purchase-api.prnd.co.kr/reconditioning", "");
      const json = (body: unknown, headers: Record<string, string> = {}, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
      if (u.endsWith("/phone_number_verifications/request/")) return json({ hash_id: "h1" });
      if (u.endsWith("/login/")) return json({ reconditioning_shop_name: "외관수리" }, { "Set-Cookie": ["sessionid=abc; Path=/", "csrftoken=tok; Path=/"].join(", ") });
      if (out) return json({}, {}, 401);
      if (u.startsWith("/reconditioning_orders/?status=requested")) {
        reads++;
        return json({ results: list, next: null });
      }
      const m = /^\/reconditioning_orders\/(\w+)\/$/.exec(u);
      if (m) return json({ status: "requested", revision: 1, car: { car_number: "12가3456", model_part_name: "기아 K5 (DL3) (19년~현재)" }, groups: [], memo: "" });
      return json({ results: [], next: null });
    }) as unknown as typeof fetch;
    await techbayRequestCode(db, advisor(), "010-1234-5678", f);
    await techbayLogin(db, advisor(), "123456", f, now);
    const titles = async (uid: string) => (await db.select().from(notification).where(eq(notification.userId, uid))).map((n) => n.title).filter((t) => t.includes("테크베이")).sort();
    // 처음엔 꺼져 있음
    expect(await techbayWatchTick(db, now, f)).toMatchObject({ ran: false, why: "off" });
    expect(await techbayWatchBadge(db)).toBeNull();
    await expect(techbayWatchSettings(db, advisor(), { on: true, roles: ["owner", "advisor"], from: "20:00", to: "08:00", every: 5 })).rejects.toThrow(/늦어야/);
    await expect(techbayWatchSettings(db, tech(), { on: true, roles: ["owner"], from: "08:00", to: "20:00", every: 5 })).rejects.toThrow();
    await techbayWatchSettings(db, advisor(), { on: true, roles: ["owner", "advisor"], from: "08:00", to: "20:00", every: 5 });
    // 서울 10:00(화) — 읽고 두 건을 한 번에 알림
    expect(await techbayWatchTick(db, now, f)).toMatchObject({ ran: true, why: "ok", neu: 2 });
    expect(await titles(ids.advisor)).toEqual(["테크베이 상품화 접수 2건 새로 들어옴: 12가3456 외 1"]);
    expect(await titles(ids.owner)).toEqual(["테크베이 상품화 접수 2건 새로 들어옴: 12가3456 외 1"]);
    expect(await techbayWatchBadge(db)).toBe(2);
    // 간격(5분) 전에는 읽지 않음
    expect(await techbayWatchTick(db, new Date(now.getTime() + 60_000), f)).toMatchObject({ ran: false, why: "wait" });
    // 감시 시간 밖(서울 20:30)·휴무일(토요일)에는 읽지 않음
    expect(await techbayWatchTick(db, new Date("2026-11-10T11:30:00Z"), f)).toMatchObject({ ran: false, why: "closed" });
    expect(await techbayWatchTick(db, new Date("2026-11-14T01:00:00Z"), f)).toMatchObject({ ran: false, why: "closed" });
    expect(reads).toBe(1);
    // 한 건을 불러와도 입고(수리 건) 전이면 숫자는 그대로(대표 2026-12-23 "접수건이 1이면 배지도 1"), 새 건만 다시 알림
    const cid = await createBusinessCustomer(db, ids.advisor, { name: "피알앤디", phone: "", memo: "", ...biz({ portal: "techbay" }) });
    await importTechbayOrders(db, advisor(), cid, ["rq1"], f, now, "requested");
    expect(await techbayWatchBadge(db)).toBe(2);
    // 화면 목록 재사용(대표 2026-12-16 "알림과 동시에"): 감시가 본 주문이 화면 목록과 다르면 재사용을 버린다
    const box = (globalThis as unknown as { __tbIntake: { c: unknown } }).__tbIntake;
    const fake = (hs: string[]) => ({ t: Date.now(), at: now.toISOString(), v: { connected: true, requested: hs.map((h) => ({ hashId: h })), missed: [], since: null } });
    box.c = fake(["rq2"]);
    list = [...list, { hash_id: "rq3", car: { car_number: "56다7890" } }];
    expect(await techbayWatchTick(db, new Date(now.getTime() + 6 * 60_000), f)).toMatchObject({ ran: true, neu: 1 });
    expect(box.c).toBeNull();
    // 같은 주문이면 재사용 그대로
    box.c = fake(["rq3", "rq2"]);
    expect(await techbayWatchTick(db, new Date(now.getTime() + 6 * 60_000), f, true)).toMatchObject({ ran: true, neu: 0 });
    expect(box.c).not.toBeNull();
    box.c = null;
    expect(await titles(ids.advisor)).toContain("테크베이 상품화 접수 1건 새로 들어옴: 56다7890");
    expect(await techbayWatchBadge(db)).toBe(3);
    // 상품화 앱에서 완료됐거나 수리 건이 생기면 빠진다
    const [po] = await db.select().from(portalOrder).where(eq(portalOrder.extId, "rq1"));
    await db.update(portalOrder).set({ payload: { ...po.payload, live: { status: "completed" } } }).where(eq(portalOrder.id, po.id));
    expect(await techbayWatchBadge(db)).toBe(2);
    await db.update(portalOrder).set({ payload: po.payload, checked: { at: now.toISOString(), by: ids.advisor, lines: [] } }).where(eq(portalOrder.id, po.id));
    expect(await techbayWatchBadge(db)).toBe(3);
    const { startRepair } = await import("@/modules/repair/service");
    await startRepair(db, ids.advisor, po.consultationId!, now);
    expect(await techbayWatchBadge(db)).toBe(2);
    // 로그인이 끊기면 '!' 와 대표에게 알림(하루 한 번)
    out = true;
    expect(await techbayWatchTick(db, new Date(now.getTime() + 12 * 60_000), f)).toMatchObject({ ran: true, why: "login" });
    expect(await techbayWatchBadge(db)).toBe("!");
    expect((await titles(ids.owner)).filter((t) => t.includes("로그인"))).toHaveLength(1);
    expect((await titles(ids.advisor)).filter((t) => t.includes("로그인"))).toHaveLength(0);
    // 끄면 숫자도 숨김
    await techbayWatchSettings(db, advisor(), { on: false, roles: ["owner"], from: "08:00", to: "20:00", every: 5 });
    expect(await techbayWatchBadge(db)).toBeNull();
  });

  it("입고 시작 때 테크베이 요청 항목이 바뀌었으면 최종본으로 고치고 다시 확인하게 한다(대표 결정 2026-12-02)", async () => {
    let items = [{ content: "앞범퍼 도색" }];
    let memo = "12/05 (금) 까지 반납";
    const f = (async (url: string, init?: RequestInit) => {
      const u = String(url).replace("https://car-purchase-api.prnd.co.kr/reconditioning", "");
      const json = (body: unknown, headers: Record<string, string> = {}, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
      if (u.endsWith("/phone_number_verifications/request/")) return json({ hash_id: "h1" });
      if (u.endsWith("/login/")) return json({ reconditioning_shop_name: "외관수리" }, { "Set-Cookie": "sessionid=abc; Path=/" });
      if (u.startsWith("/reconditioning_orders/?")) return json({ results: [{ hash_id: "ch1", requested_at: "2026-11-09T10:00:00" }], next: null });
      if (u === "/reconditioning_orders/ch1/") return json({ status: "requested", revision: 1, car: { car_number: "56다7890", model_part_name: "기아 K5 (DL3) (19년~현재)" }, groups: [{ type_display: "판금/도색", items }], memo });
      return json({}, {}, 404);
    }) as unknown as typeof fetch;
    await techbayRequestCode(db, advisor(), "010-1234-5678", f);
    await techbayLogin(db, advisor(), "123456", f, now);
    const cid = await createBusinessCustomer(db, ids.advisor, { name: "피알앤디", phone: "", memo: "", ...biz({ portal: "techbay" }) });
    const [made] = await importTechbayOrders(db, advisor(), cid, ["ch1"], f, now, "requested");
    expect(await refreshTechbayOrder(db, advisor(), made.consultId, f, now)).toEqual({ changed: false });
    // 차가 오기 전에 테크베이가 항목·메모를 고침
    items = [{ content: "앞범퍼 도색" }, { content: "운 뒤 도어 찍힘 - 판금" }];
    memo = "12/06 (토) 까지 반납";
    await db.update(portalOrder).set({ checked: { at: now.toISOString(), by: ids.advisor, lines: [] } }).where(eq(portalOrder.consultationId, made.consultId));
    expect(await refreshTechbayOrder(db, advisor(), made.consultId, f, now)).toEqual({ changed: true, what: ["작업 항목", "메모"] });
    const [cs] = await db.select().from(consultation).where(eq(consultation.id, made.consultId));
    expect(cs.needs).toMatch(/운 뒤 도어 찍힘/);
    expect(cs.needs).toMatch(/12\/06/);
    expect(cs.wantDate).toBe("2026-12-06");
    const [po] = await db.select().from(portalOrder).where(eq(portalOrder.consultationId, made.consultId));
    expect(po.checked).toBeNull(); // 작업 내용 확인을 다시
    expect((po.payload as { source?: string }).source).toBe("requested");
    // 연결이 끊겨도 입고는 막지 않고 이유만
    const { techbayLogout } = await import("@/modules/partner/service");
    await techbayLogout(db, advisor());
    expect(await refreshTechbayOrder(db, advisor(), made.consultId, f, now)).toMatchObject({ error: expect.stringMatching(/연결/) });
  });

  it("현행(입고완료에서 불러온 주문)은 입고 시작해도 테크베이에 보내지 않는다", async () => {
    const tb = fakeTechbay();
    await techbayRequestCode(db, advisor(), "010-1234-5678", tb.f);
    await techbayLogin(db, advisor(), "123456", tb.f, now);
    const cid = await createBusinessCustomer(db, ids.advisor, { name: "헤이딜러", phone: "", memo: "", ...biz({ portal: "techbay" }) });
    const [made] = await importTechbayOrders(db, advisor(), cid, ["ord1"], tb.f, now);
    expect((await portalOrderView(db, { consultationId: made.consultId }))!.autoIntake).toBe(false);
    expect(await syncTechbayReception(db, advisor(), { consultationId: made.consultId }, tb.f, now)).toBeNull();
    expect(tb.calls.some((c) => c.startsWith("POST /reconditioning_orders/"))).toBe(false);
  });

  it("요청 줄마다 진단 줄, 도색만이면 판금 없음, 기타로 둔 판금·도색 줄은 진단에서 다시 넣는다(2026-12-01)", async () => {
    const tb = fakeTechbay(true);
    await techbayRequestCode(db, advisor(), "010-1234-5678", tb.f);
    await techbayLogin(db, advisor(), "123456", tb.f, now);
    const cid = await createBusinessCustomer(db, ids.advisor, { name: "피알앤디", phone: "", memo: "", ...biz({ portal: "techbay" }) });
    const [made] = await importTechbayOrders(db, advisor(), cid, ["ord3"], tb.f, now);
    // 희망 납기 = 메모의 반납일, 기타 요구는 작업 항목·메모로 나눠 보임
    const [c0] = await db.select().from(consultation).where(eq(consultation.id, made.consultId));
    expect(c0.wantDate).toBe("2026-12-02");
    const { parseTechbayNeeds } = await import("@/modules/partner/techbay-needs");
    const nv = parseTechbayNeeds(c0.needs)!;
    expect(nv.items).toHaveLength(3);
    expect(nv.memo.map((m) => m.steps.length)).toEqual([0, 2]);
    const { startRepair, seedDiagnosis, techbayGapsOf, settleTechbayGap, confirmDiagnosis, listDamage } = await import("@/modules/repair/service");
    const { confirmTechbayCheck, techbayCheckView } = await import("@/modules/partner/techbay-check");
    const view = (await techbayCheckView(db, made.consultId))!;
    expect(view.lines.map((l) => l.status)).toEqual(["ok", "ok", "ok"]);
    // 예전처럼 2번 줄을 기타 요구로 두고 입고해도
    await confirmTechbayCheck(db, advisor(), made.consultId, { 2: { skip: true } }, [], now);
    const { id: roId } = await startRepair(db, ids.advisor, made.consultId, now);
    await db.update(repairOrder).set({ status: "checked" }).where(eq(repairOrder.id, roId));
    expect(await seedDiagnosis(db, ids.advisor, roId)).toBe(2);
    let lines = await listDamage(db, roId);
    expect(lines.map((l) => [l.part, l.method])).toEqual([
      ["f_bumper", "paint"],
      ["l_r_door", "partial"],
    ]);
    // 빠진 판금·도색 요청은 '확인 필요'로 남고, 진단 확인을 막는다
    const gaps = await techbayGapsOf(db, roId);
    expect(gaps).toMatchObject([{ no: 2, items: [{ part: "r_f_fender", kind: "S" }], method: "paint", why: null }]);
    const foreman = { id: ids.manager, roles: ["plant_manager" as const] };
    await expect(confirmDiagnosis(db, foreman, roId, "")).rejects.toThrow(/테크베이 요청 2번/);
    expect(await settleTechbayGap(db, foreman, roId, 2, "add")).toBe(1);
    lines = await listDamage(db, roId);
    expect(lines.map((l) => [l.seq, l.part, l.method])).toEqual([
      [1, "f_bumper", "paint"],
      [2, "l_r_door", "partial"],
      [3, "r_f_fender", "paint"],
    ]);
    expect(await techbayGapsOf(db, roId)).toEqual([]);
    await expect(settleTechbayGap(db, foreman, roId, 2, "add")).rejects.toThrow(/이미 정리/);
    const [cs] = await db.select().from(consultation).where(eq(consultation.id, made.consultId));
    expect((cs.damageParts ?? "").split("\n")).toHaveLength(3);
    await confirmDiagnosis(db, foreman, roId, "");
  });

  it("빠진 요청 줄을 이미 있는 진단 번호에 이으면 그 번호가 요청을 맡는다(대표 2026-12-28 51루1411 요7)", async () => {
    const tb = fakeTechbay(true);
    await techbayRequestCode(db, advisor(), "010-1234-5678", tb.f);
    await techbayLogin(db, advisor(), "123456", tb.f, now);
    const cid = await createBusinessCustomer(db, ids.advisor, { name: "피알앤디2", phone: "", memo: "", ...biz({ portal: "techbay" }) });
    const [made] = await importTechbayOrders(db, advisor(), cid, ["ord3"], tb.f, now);
    const { startRepair, seedDiagnosis, techbayGapsOf, settleTechbayGap, listDamage } = await import("@/modules/repair/service");
    const { confirmTechbayCheck } = await import("@/modules/partner/techbay-check");
    await confirmTechbayCheck(db, advisor(), made.consultId, { 2: { skip: true } }, [], now);
    const { id: roId } = await startRepair(db, ids.advisor, made.consultId, now);
    await db.update(repairOrder).set({ status: "checked" }).where(eq(repairOrder.id, roId));
    await seedDiagnosis(db, ids.advisor, roId);
    const foreman = { id: ids.manager, roles: ["plant_manager" as const] };
    const first = (await listDamage(db, roId))[0];
    await expect(settleTechbayGap(db, foreman, roId, 2, "link")).rejects.toThrow(/진단 번호를 고르세요/);
    expect(await settleTechbayGap(db, foreman, roId, 2, "link", first.id)).toBe(first.seq);
    const after = (await listDamage(db, roId)).find((d) => d.id === first.id)!;
    expect(after.reqNos).toEqual([...new Set([...(first.reqNos ?? []), 2])].sort((a, b) => a - b));
    expect(await techbayGapsOf(db, roId)).toEqual([]);
    // 진단 줄은 늘지 않는다
    expect(await listDamage(db, roId)).toHaveLength(2);
  });
});
