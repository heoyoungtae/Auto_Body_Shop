// 통장·카드·홈택스 내역 연동(대표 결정 2026-11-13, 무료 방식): 문자 수신 주소·엑셀 올리기·같은 거래 합치기·전표와 맞추기·할 일·현금흐름
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import * as schema from "@/db/schema";
import { act } from "@/modules/approval/service";
import {
  bankFlows,
  bankTodos,
  classifyTx,
  confirmClaimFromTx,
  importFile,
  ingestSms,
  issueToken,
  loadFeed,
  noteRejected,
  listTx,
  payFromTx,
  rereadFailed,
  saveAccount,
  tokenOk,
  undoImport,
  unlinkTx,
  runMatching,
} from "@/modules/bank/service";
import { createExpense, type ExpenseInput } from "@/modules/money/expense";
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
const now = new Date("2026-11-12T01:00:00Z"); // 서울 2026-11-12(목)
const owner = () => ({ id: ids.owner, roles: ["owner" as const] });
const acct = () => ({ id: ids.account, roles: ["accounting" as const] });
const fx = (n: string) => new Uint8Array(readFileSync(`tests/fixtures/bank/${n}`));
const exp = (over: Partial<ExpenseInput>): ExpenseInput => ({ category: "consumable", supplierId: "", payeeName: "오토파츠몰", sourceKind: "none", sourceId: "", purpose: "연마지", supplyWon: 40_000, vatWon: 4_000, evidenceKind: "card", evidenceNo: "30012345", evidenceOn: "2026-11-12", dueOn: "", payMethod: "card", files: [], ...over });
async function approve(approvalDocId: string) {
  const [doc] = await db.select().from(schema.approvalDoc).where(eq(schema.approvalDoc.id, approvalDocId));
  const who = (doc.steps as { kind: string; candidates: string[] }[]).find((s) => s.kind === "approve")!.candidates[0];
  await act(db, approvalDocId, who, "approve", null, now);
}
async function setup() {
  const kb = await saveAccount(db, owner(), { kind: "bank", company: "kb", name: "사업용 국민", digits: "4567", payDay: null, sms: true });
  const card = await saveAccount(db, owner(), { kind: "card", company: "shinhan_card", name: "사업용 신한카드", digits: "1234", payDay: 14, sms: true });
  return { kb, card };
}

describe("연동 설정", () => {
  it("대표만 등록·주소 발급, 같은 회사 둘이면 끝자리 필수, 주소 열쇠는 해시로 확인", async () => {
    await expect(saveAccount(db, acct(), { kind: "bank", company: "kb", name: "", digits: "", payDay: null, sms: true })).rejects.toThrow(/대표/);
    await saveAccount(db, owner(), { kind: "bank", company: "kb", name: "", digits: "", payDay: null, sms: true });
    await expect(saveAccount(db, owner(), { kind: "bank", company: "kb", name: "둘째", digits: "", payDay: null, sms: true })).rejects.toThrow(/끝자리/);
    const t = await issueToken(db, owner(), now);
    expect(await tokenOk(db, t)).toBe(true);
    expect(await tokenOk(db, `${t}x`)).toBe(false);
    const t2 = await issueToken(db, owner(), now);
    expect(await tokenOk(db, t)).toBe(false);
    expect(await tokenOk(db, t2)).toBe(true);
  });

  it("휴대폰이 예전 주소로 보내면 틀린 주소 요청으로 세고 할 일로 알린다, 은행 문자 아닌 것도 횟수만 남긴다", async () => {
    await saveAccount(db, owner(), { kind: "bank", company: "kb", name: "", digits: "", payDay: null, sms: true });
    const old = await issueToken(db, owner(), now);
    await issueToken(db, owner(), now); // 미니 PC로 옮기며 새로 만듦
    await noteRejected(db, old, now);
    await noteRejected(db, "short", now); // 아무 주소나 두드린 것은 안 셈
    expect((await loadFeed(db)).rejected.n).toBe(1);
    const todos = await bankTodos(db, owner(), "2026-11-12");
    expect(todos.some((t) => /예전 '문자 받는 주소'/.test(t.what))).toBe(true);
    await ingestSms(db, "시험 문자입니다", now);
    const cfg = await loadFeed(db);
    expect(cfg.ignored.n).toBe(1);
    expect(cfg.lastSmsAt).not.toBeNull();
    expect(cfg.recent[0].status).toBe("ignored");
  });

  it("문자 받는 주소: GET 으로 msg 이름에 담아 보내도 받는다, 처리 결과는 최근 기록에 남는다", async () => {
    await saveAccount(db, owner(), { kind: "bank", company: "ibk", name: "", digits: "", payDay: null, sms: true });
    const t = await issueToken(db, owner(), now);
    (globalThis as unknown as { __db?: Promise<Db> }).__db = Promise.resolve(db); // 경로가 이 시험 DB 를 쓰게
    const { GET } = await import("@/app/api/bank-sms/[token]/route");
    const res = await GET(new Request(`http://x/api/bank-sms/${t}?msg=${encodeURIComponent("보낸사람 : 15662566() [Web발신] 2026/11/20 13:41 출금 50,000원 잔액 1,234,567원 한빛상사")}`), { params: Promise.resolve({ token: t }) });
    expect(((await res.json()) as { status: string }).status).toBe("added");
    const cfg = await loadFeed(db);
    expect(cfg.recent[0]).toMatchObject({ status: "added" });
    (globalThis as unknown as { __db?: Promise<Db> }).__db = undefined;
  });
});

describe("문자 받기", () => {
  it("등록한 통장 문자만 넣고, 같은 문자는 한 번만, 등록 안 된 계좌 문자는 내용을 버린다", async () => {
    await setup();
    const sms = "[KB]11/10 09:12\n123456**4567\n한빛도료\n출금\n330,000\n잔액1,670,000";
    expect((await ingestSms(db, sms, now)).status).toBe("added");
    expect((await ingestSms(db, sms, now)).status).toBe("dup");
    const other = await ingestSms(db, "[신한] 11/12 10:00 110-***-999999 입금 50,000 잔액 100,000 엄마", now);
    expect(other.status).toBe("unknown");
    expect((await ingestSms(db, "[신한] 인증번호 [123456]", now)).status).toBe("ignored");
    const rows = await db.select().from(schema.bankTx);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: "out", on: "2026-11-10", at: "09:12", amountWon: 330_000, balanceWon: 1_670_000, party: "한빛도료", source: "sms" });
  });

  it("문자로 받은 거래를 엑셀로 다시 올리면 한 줄로 합치고(긴 이름·빈 칸 채움), 국민연금은 4대보험으로 분류", async () => {
    await setup();
    await ingestSms(db, "[KB]11/10 09:12\n123456**4567\n한빛도\n출금\n330,000\n잔액1,670,000", now);
    const r = await importFile(db, acct(), { bytes: fx("kb-bank.xlsx"), fileName: "kb-bank.xlsx", kind: "auto", accountId: "" }, now);
    expect(r).toMatchObject({ kind: "bank", added: 2, dup: 1, account: "사업용 국민 (4567)" });
    const rows = await db.select().from(schema.bankTx).orderBy(schema.bankTx.on, schema.bankTx.at);
    expect(rows).toHaveLength(3);
    expect(rows[0].party).toBe("한빛도료");
    const pension = rows.find((x) => x.party === "국민연금공단")!;
    expect(pension).toMatchObject({ matchKind: "class", cls: "social", matchedAuto: true });
    // 같은 파일을 또 올려도 늘지 않는다
    expect((await importFile(db, acct(), { bytes: fx("kb-bank.xlsx"), fileName: "kb-bank.xlsx", kind: "auto", accountId: "" }, now)).added).toBe(0);
  });
});

describe("전표와 맞추기", () => {
  it("카드 승인 문자는 같은 승인번호의 카드 결의서와 저절로 이어지고, 결의서 없는 카드는 할 일이 된다", async () => {
    await setup();
    const e = await createExpense(db, acct(), exp({}), now);
    await approve(e.approvalDocId);
    await ingestSms(db, "신한카드(1234)승인 홍*동 44,000원(일시불)11/12 14:23 오토파츠몰 누적1,234,567원", now);
    await ingestSms(db, "신한카드(1234)승인 홍*동 12,000원(일시불)11/12 18:00 다이소 누적1,246,567원", now);
    const rows = await db.select().from(schema.bankTx).orderBy(schema.bankTx.amountWon);
    expect(rows[1]).toMatchObject({ matchKind: "expense", matchId: e.id, matchedAuto: true });
    expect(rows[0].matchKind).toBeNull();
    const todos = await bankTodos(db, acct(), "2026-11-12");
    expect(todos.map((t) => t.what)).toContain("카드 사용 결의: 다이소 12,000원");
    expect(todos.find((t) => t.what.includes("다이소"))!.href).toBe(`/money/expenses/new?tx=${rows[0].id}`);
    expect(await bankTodos(db, { id: ids.manager, roles: ["plant_manager"] }, "2026-11-12")).toEqual([]);
  });

  it("카드 취소는 원래 승인과 짝지어 둘 다 정리된다(엑셀)", async () => {
    await setup();
    const r = await importFile(db, acct(), { bytes: fx("card-small.xls"), fileName: "card-small.xls", kind: "auto", accountId: "" }, now);
    expect(r).toMatchObject({ kind: "card", added: 2 });
    const rows = await db.select().from(schema.bankTx);
    expect(rows.every((x) => x.matchKind === "tx")).toBe(true);
    expect(rows.find((x) => x.kind === "card")!.matchNote).toBe("취소됨");
  });

  it("승인된 결의서와 금액이 같은 출금은 '지급 처리' 후보 → 누르면 지급일=출금일로 지급하고 잇는다", async () => {
    await setup();
    const e = await createExpense(db, acct(), exp({ category: "rent", payeeName: "건물주", purpose: "11월 임차료", supplyWon: 300_000, vatWon: 30_000, evidenceKind: "tax_invoice", evidenceNo: "TI-1", payMethod: "transfer" }), now);
    await approve(e.approvalDocId);
    await ingestSms(db, "[KB]11/10 09:12\n123456**4567\n건물주\n출금\n330,000\n잔액1,670,000", now);
    const { list } = await listTx(db, acct(), { filter: "todo", from: "2026-11-01", to: "2026-11-30" }, now);
    expect(list[0].cands).toEqual([expect.objectContaining({ kind: "expense", id: e.id, act: "pay", sure: false })]);
    await payFromTx(db, acct(), list[0].t.id, e.id, now);
    const [x] = await db.select().from(schema.expense).where(eq(schema.expense.id, e.id));
    expect(x.paidOn).toBe("2026-11-10");
    const [t] = await db.select().from(schema.bankTx);
    expect(t).toMatchObject({ matchKind: "expense", matchNo: e.docNo, matchedAuto: false });
    // 풀면 다시 맞출 거래가 되고, 저절로 다시 잇지 않는다
    await unlinkTx(db, acct(), t.id);
    await runMatching(db, now);
    expect((await db.select().from(schema.bankTx))[0].matchKind).toBeNull();
  });

  it("보험사 입금: 보험사 이름이 비슷하고 청구액 이하면 후보 → 확인하면 보험 입금·입금 전표(PM)까지", async () => {
    await setup();
    const { roId } = await approvedRepair(db, ids, now);
    await db.update(schema.repairOrder).set({ insurance: "own", insurer: "삼성화재", claimNo: "1" }).where(eq(schema.repairOrder.id, roId));
    await db.insert(schema.insuranceClaim).values({ docNo: "CH-2611-0001", repairOrderId: roId, status: "claimed", insurer: "삼성화재", claimNo: "1", coverage: "own", claimedWon: 1_320_000, claimedAt: now });
    await ingestSms(db, "[KB]11/12 10:00\n123456**4567\n삼성화재해\n입금\n1,300,000\n잔액2,970,000", now);
    const { list } = await listTx(db, acct(), { filter: "todo" }, now);
    const c = list[0].cands.find((x) => x.act === "claim")!;
    expect(c).toMatchObject({ id: roId, cutWon: 20_000 });
    await expect(confirmClaimFromTx(db, acct(), list[0].t.id, roId, "", now)).rejects.toThrow(/감액 사유/);
    const pm = await confirmClaimFromTx(db, acct(), list[0].t.id, roId, "공임 일부 불인정", now);
    const [p] = await db.select().from(schema.payment).where(eq(schema.payment.docNo, pm));
    expect(p).toMatchObject({ amountWon: 1_300_000, receivedOn: "2026-11-12", payer: "insurer" });
    expect((await db.select().from(schema.bankTx))[0]).toMatchObject({ matchKind: "payment", matchId: p.id });
  });

  it("분류: 기타·개인은 사유가 필요하고, 현금흐름 자료는 분류별로 모으며 개인·내 계좌끼리는 뺀다", async () => {
    await setup();
    await importFile(db, acct(), { bytes: fx("kb-bank.xlsx"), fileName: "kb-bank.xlsx", kind: "bank", accountId: "" }, now);
    const rows = await db.select().from(schema.bankTx);
    const ins = rows.find((x) => x.kind === "in")!;
    await expect(classifyTx(db, acct(), ins.id, "personal", "", now)).rejects.toThrow(/사유/);
    await classifyTx(db, acct(), ins.id, "personal", "대표 개인 보험금", now);
    const f = await bankFlows(db, "2026-11-01", "2026-11-30");
    expect(f.inWon).toBe(0);
    expect(f.outWon).toBe(450_000);
    expect(f.groups.find((g) => g.key === "cls:social")).toMatchObject({ outWon: 120_000, flow: "영업" });
    expect(f.balances[0]).toMatchObject({ bal: 2_870_000, on: "2026-11-11" });
  });
});

describe("엑셀 올리기", () => {
  it("통장이 둘이면 고르라고 하고, 되돌리기는 사람이 맞춘 줄만 남긴다", async () => {
    await setup();
    const ibk = await saveAccount(db, owner(), { kind: "bank", company: "ibk", name: "기업", digits: "0111", payDay: null, sms: false });
    await expect(importFile(db, acct(), { bytes: fx("hana-bank.xls"), fileName: "hana-bank.xls", kind: "auto", accountId: "" }, now)).rejects.toThrow(/어느 통장/);
    const r = await importFile(db, acct(), { bytes: fx("ibk-big.xls"), fileName: "ibk-big.xls", kind: "auto", accountId: ibk.id }, now);
    expect(r.added).toBe(300);
    const one = (await db.select().from(schema.bankTx).where(eq(schema.bankTx.importId, r.importId)))[0];
    await classifyTx(db, acct(), one.id, "fee", "", now);
    expect(await undoImport(db, acct(), r.importId, now)).toEqual({ removed: 299, kept: 1 });
    await expect(undoImport(db, acct(), r.importId, now)).rejects.toThrow(/이미/);
  });

  it("홈택스 매입 세금계산서는 결의서의 증빙 번호와 이어진다", async () => {
    await setup();
    const { saveShopInfo } = await import("@/modules/platform/shop");
    await saveShopInfo(db, ids.owner, { name: "외관수리", ceo: "김대표", bizNo: "220-81-62517", repairRegNo: "제1호", address: "경기도", phone: "031-000-0000" });
    const e = await createExpense(db, acct(), exp({ category: "paint", payeeName: "한빛도료", supplyWon: 300_000, vatWon: 30_000, evidenceKind: "tax_invoice", evidenceNo: "20261110-41000000-12345678", payMethod: "transfer" }), now);
    const r = await importFile(db, acct(), { bytes: fx("hometax-tax.xlsx"), fileName: "hometax-tax.xlsx", kind: "auto", accountId: "" }, now);
    expect(r).toMatchObject({ kind: "tax", added: 2 });
    const rows = await db.select().from(schema.bankTx);
    expect(rows.find((x) => x.kind === "tax_buy")).toMatchObject({ matchKind: "expense", matchId: e.id });
    expect(rows.find((x) => x.kind === "tax_sale")!.matchKind).toBeNull();
    expect((await bankTodos(db, acct(), "2026-11-12")).some((t) => t.what === "홈택스 증빙 맞추기 1건")).toBe(true);
  });
});

describe("문자 → 통장 고르기", () => {
  it("끝자리를 적어 둔 통장이라도, 문자에 끝자리가 없고 그 은행 통장이 하나뿐이면 그 통장에 넣는다", async () => {
    await saveAccount(db, owner(), { kind: "bank", company: "ibk", name: "사업자 통장", digits: "061", payDay: null, sms: true });
    const r = await ingestSms(db, "보낸사람 : 15662566() [Web발신] 2026/11/20 13:41 출금 50,000원 잔액 1,234,567원 한빛상사", now);
    expect(r.status).toBe("added");
    const r2 = await ingestSms(db, "[IBK] 11/20 13:50 출금 30,000원 잔액 1,204,567원 123-******-01-099 다른통장", now);
    expect(r2.status).toBe("unknown"); // 끝자리가 보이는데 다르면 넣지 않는다
  });
});

describe("읽지 못한 문자 다시 읽기(대표 2026-12-11 수수료 문자)", () => {
  it("예전에 못 읽은 기업은행 수수료 문자를 받은 날짜·시각 그대로 넣고, 목록에서 뺀다. 회계는 못 누른다", async () => {
    await saveAccount(db, owner(), { kind: "bank", company: "ibk", name: "사업자 통장", digits: "061", payDay: null, sms: true });
    // 고치기 전 서버가 남긴 그대로(받은 때 2026-12-10 09:26 서울)
    const cfg = await loadFeed(db);
    const at = "2026-12-10T00:26:31.000Z";
    const text = "보낸사람 : 15662566() [Web발신] SMS통지수수료 900원 출금 잔액7,426,970원 491***86601061 기업은행";
    await db.update(schema.appConfig).set({ data: { ...cfg, failed: [{ at, reason: "금액을 찾지 못함", text }] } }).where(eq(schema.appConfig.key, "bankfeed"));
    await expect(rereadFailed(db, acct())).rejects.toThrow();
    const r = await rereadFailed(db, owner(), at);
    expect(r.map((x) => x.status)).toEqual(["added"]);
    const after = await loadFeed(db);
    expect(after.failed).toEqual([]);
    expect(after.smsCount).toBe(cfg.smsCount); // 다시 읽기는 받은 수에 더하지 않음
    const [tx] = await db.select().from(schema.bankTx);
    expect(tx).toMatchObject({ kind: "out", amountWon: 900, balanceWon: 7426970, on: "2026-12-10", at: "09:26" });
    await expect(rereadFailed(db, owner(), at)).rejects.toThrow(/다시 읽을 문자가 없습니다/);
  });

  it("설정에서 낱말을 더하면 못 읽던 문자도 다시 읽힌다", async () => {
    await saveAccount(db, owner(), { kind: "bank", company: "ibk", name: "사업자 통장", digits: "061", payDay: null, sms: true });
    const sms = "[Web발신] 통지료 900원 빠짐 잔액7,426,970원 491***86601061 기업은행";
    expect((await ingestSms(db, sms, now)).status).toBe("failed");
    expect((await rereadFailed(db, owner()))[0].status).toBe("failed");
    const { saveSmsWords } = await import("@/modules/purchase/money-basis-store");
    await saveSmsWords(db, owner(), "out", "출금, 지급, 빠짐", now);
    expect((await rereadFailed(db, owner()))[0].status).toBe("added");
    expect((await loadFeed(db)).failed).toEqual([]);
  });
});

describe("문자 받는 주소: 전달 앱마다 다른 꼴", () => {
  const SMS = "보낸사람 : 15662566()\n[Web발신]\n2026/11/20 13:41\n출금 1원\n잔액 19,405,246원\n문자테스트\n491***86601061\n기업";
  async function setup() {
    await saveAccount(db, owner(), { kind: "bank", company: "ibk", name: "사업자 통장", digits: "061", payDay: null, sms: true });
    const t = await issueToken(db, owner(), now);
    (globalThis as unknown as { __db?: Promise<Db> }).__db = Promise.resolve(db);
    const route = await import("@/app/api/bank-sms/[token]/route");
    return { t, route, ctx: { params: Promise.resolve({ token: t }) } };
  }
  const done = () => ((globalThis as unknown as { __db?: Promise<Db> }).__db = undefined);

  it("실제 기업은행 문자(전달 앱 머리 포함)를 061 통장에 넣는다", async () => {
    const { t, route, ctx } = await setup();
    const res = await route.POST(new Request(`http://x/api/bank-sms/${t}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: SMS }) }), ctx);
    expect(((await res.json()) as { status: string }).status).toBe("added");
    done();
  });

  it("모르는 이름의 JSON·폼·multipart 도 받는다", async () => {
    const { t, route } = await setup();
    const ctx = () => ({ params: Promise.resolve({ token: t }) });
    const r1 = await route.POST(new Request(`http://x/a`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ from: "15662566", smsBody: SMS }) }), ctx());
    expect(((await r1.json()) as { status: string }).status).toBe("added");
    const fd = new FormData();
    fd.set("sender", "15662566");
    fd.set("contents", SMS.replace("출금 1원", "출금 2원"));
    const r2 = await route.POST(new Request(`http://x/a`, { method: "POST", body: fd }), ctx());
    expect(((await r2.json()) as { status: string }).status).toBe("added");
    const r3 = await route.POST(new Request(`http://x/a`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ from: "1", mms: SMS.replace("출금 1원", "출금 3원") }).toString() }), ctx());
    expect(((await r3.json()) as { status: string }).status).toBe("added");
    done();
  });

  it("내용 없는 요청·주소만 연 GET 도 받은 기록에 꼴을 남긴다", async () => {
    const { t, route } = await setup();
    const ctx = () => ({ params: Promise.resolve({ token: t }) });
    expect((await route.POST(new Request(`http://x/a`, { method: "POST" }), ctx())).status).toBe(400);
    expect((await route.GET(new Request(`http://x/a`), ctx())).status).toBe(200);
    const cfg = await loadFeed(db);
    expect(cfg.recent.map((r) => r.status)).toEqual(["empty", "empty"]);
    expect(cfg.recent[0].note).toMatch(/GET/);
    expect(cfg.recent[0].note).toMatch(/보낸 프로그램 모름/);
    await route.GET(new Request(`http://x/a`, { headers: { "user-agent": "okhttp/4.12.0", "x-sms-from": "15662566" } }), ctx());
    expect((await loadFeed(db)).recent[0].note).toMatch(/okhttp.*x-sms-from/);
    const r = await route.GET(new Request(`http://x/a`, { headers: { "x-message": encodeURIComponent(SMS.replace("출금 1원", "출금 4원")) } }), ctx());
    expect(((await r.json()) as { status: string }).status).toBe("added");
    done();
  });
});
