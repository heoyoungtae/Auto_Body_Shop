// 매입처 청구서 대조(대표 2026-12-04 "매입처 지급결의도 결제조건에 따라 매입처의 청구서를 확인한 후", "청구서 증빙 첨부, 대조 확인 후 결의").
// 월 결제 등(설정 › 거래처 청구 › 매입처 청구서 대조) 채무는 입고월마다 모아 두고, 업체 청구서(번호·청구일·금액·증빙 파일)를 받아
// 우리 매입 합계와 맞춰 '확인'하면 그 채무만 지급 결의할 수 있다. 금액이 다르면 까닭을 적어야 확인된다. 결의 전이면 확인을 취소할 수 있다.
// 업체가 깎아 준 금액은 '매입할인'으로 적으면 음수 채무(sourceKind discount)가 청구서에 함께 묶여 외상이 청구 금액과 같아진다(대표 2027-01-02).
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { apBill, payable, supplier } from "@/db/schema";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { writeAudit } from "@/modules/platform/audit";
import { UserError } from "@/modules/platform/errors";
import { DOC_TYPES, MAX_DOC_BYTES, sniffDoc, storeFile } from "@/modules/platform/storage";
import { loadLedgerBasis } from "./ledger-basis-store";
import { needsApBill } from "./ledger-rules";
import { listPayables, syncPayables, type PayableRow } from "./payable";
import { settleDiscount, splitByShare } from "./rules";
import { josa } from "@/modules/platform/josa";

type Actor = { id: string; roles: readonly Role[] };
export type ApBillUpload = { name: string; bytes: Uint8Array };

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;
const lastDay = (ym: string) => {
  const [y, m] = ym.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};

/** 한 업체의 청구서 대조 현황: 대조 기다리는 채무(입고월별)와 확인한 청구서 */
export async function apBillBoard(db: Db, supplierId: string, now = new Date()) {
  await syncPayables(db, now);
  const basis = await loadLedgerBasis(db);
  const all = await listPayables(db, supplierId);
  const waiting = all.filter((x) => x.status === "open" && needsApBill(x.payTerm, basis) && !x.apBillId);
  const months = new Map<string, PayableRow[]>();
  for (const x of waiting) months.set(x.accruedOn.slice(0, 7), [...(months.get(x.accruedOn.slice(0, 7)) ?? []), x]);
  const groups = [...months.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([ym, items]) => ({ ym, from: `${ym}-01`, to: lastDay(ym), items: items.sort((a, b) => a.accruedOn.localeCompare(b.accruedOn)), sum: items.reduce((s, x) => s + x.amountWon, 0) }));
  const bills = await db.select().from(apBill).where(and(eq(apBill.supplierId, supplierId), isNull(apBill.cancelledAt))).orderBy(desc(apBill.billedOn), desc(apBill.createdAt));
  const billRows = bills.map((b) => {
    const items = all.filter((x) => x.apBillId === b.id);
    return { ...b, items, settled: items.some((x) => x.status !== "open"), open: items.filter((x) => x.status === "open") };
  });
  return { needs: basis.apCheck.length > 0, terms: basis.apCheck, groups, bills: billRows };
}
export type ApBillBoard = Awaited<ReturnType<typeof apBillBoard>>;

async function saveFiles(id: string, actor: Actor, files: ApBillUpload[], now: Date) {
  const out: { path: string; name: string; at: string; by: string }[] = [];
  for (const f of files) {
    if (f.bytes.length > MAX_DOC_BYTES) throw new UserError(`${f.name}: 8MB가 넘습니다`);
    const type = sniffDoc(f.bytes);
    if (!type) throw new UserError(`${f.name}: 사진(JPG·PNG·WEBP)이나 PDF만 붙입니다`);
    const path = await storeFile(`apbill/${id}`, f.bytes, DOC_TYPES[type]);
    out.push({ path, name: f.name.slice(0, 120) || `청구서.${DOC_TYPES[type]}`, at: now.toISOString(), by: actor.id });
  }
  return out;
}

/** 업체 청구서 대조 확인: 증빙을 붙이고 고른 채무와 금액을 맞춘다 */
export async function checkApBill(
  db: Db,
  actor: Actor,
  input: { supplierId: string; payableIds: string[]; billNo: string; billedOn: string; amountWon: number | null; diffNote: string; files: ApBillUpload[]; /** 매입할인(부가세 포함, 양수) */ discountWon?: number | null },
  now = new Date(),
) {
  if (!can(actor, "expense.draft")) throw new UserError("매입처 청구서 대조는 지급 결의를 쓰는 사람(공장장·회계 담당·대표)이 합니다");
  const [s] = await db.select({ id: supplier.id, name: supplier.name }).from(supplier).where(eq(supplier.id, input.supplierId));
  if (!s) throw new UserError("없는 매입처입니다");
  if (!input.payableIds.length) throw new UserError("청구서에 든 매입 건을 고르세요");
  if (!ISO.test(input.billedOn)) throw new UserError("청구일을 적으세요");
  if (input.amountWon == null || !(input.amountWon > 0)) throw new UserError("업체 청구 금액을 적으세요");
  const files = input.files.filter((f) => f.bytes.length);
  if (!files.length) throw new UserError("업체 청구서 증빙(사진·PDF)을 붙이세요");
  const basis = await loadLedgerBasis(db);
  const open = (await listPayables(db, s.id)).filter((x) => x.status === "open" && needsApBill(x.payTerm, basis) && !x.apBillId);
  const picked = open.filter((x) => input.payableIds.includes(x.id));
  if (picked.length !== new Set(input.payableIds).size) throw new UserError("고른 매입 건 중 이미 대조했거나 결의한 것이 있습니다. 화면을 새로 열어 다시 고르세요");
  const ourWon = picked.reduce((a, x) => a + x.amountWon, 0);
  const note = input.diffNote.trim();
  // 매입할인(대표 2027-01-02, 세금계산서는 할인을 뺀 금액으로 발급): 할인 뒤 외상 = 우리 합계 − 할인 = 세금계산서·지급 금액.
  // 청구서가 할인을 이미 뺀 금액이면 청구 금액 = 우리 합계 − 할인, 할인을 따로 적은 청구서면 청구 금액 = 우리 합계. 둘 다 까닭 없이 맞는 것으로 본다.
  const discount = Math.max(0, Math.round(input.discountWon ?? 0));
  let disc = { supply: 0, vat: 0 };
  if (discount) {
    if (discount >= ourWon) throw new UserError(`매입할인 ${won(discount)}${josa(won(discount), "이")} 고른 매입 합계 ${won(ourWon)}보다 작아야 합니다`);
    if (!note) throw new UserError("매입할인의 까닭(예: 12월 거래 할인)을 적어야 확인됩니다");
    const net = ourWon - discount;
    const netSupply = Math.round(net / 1.1);
    const d = settleDiscount({ supply: picked.reduce((a, x) => a + x.supplyWon, 0), vat: picked.reduce((a, x) => a + x.vatWon, 0) }, { supply: netSupply, vat: net - netSupply }, discount);
    if (d.error) throw new UserError(d.error);
    disc = { supply: d.supply, vat: d.vat };
  }
  const diff = input.amountWon === ourWon ? 0 : input.amountWon + discount - ourWon;
  if (diff !== 0 && !note) throw new UserError(`업체 청구 ${won(input.amountWon)}${josa(won(input.amountWon), "과")} 우리 매입 합계 ${won(ourWon)}${josa(won(ourWon), "이")} ${won(Math.abs(diff))} 다릅니다. 업체에 확인하고 까닭을 적어야 확인됩니다. 업체가 깎아 준 금액이면 매입할인에 적으세요`);
  const on = picked.map((x) => x.accruedOn).sort();
  const id = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(apBill)
      .values({ supplierId: s.id, billNo: input.billNo.trim().slice(0, 40) || null, billedOn: input.billedOn, periodFrom: on[0], periodTo: on.at(-1)!, amountWon: input.amountWon!, ourWon, discountWon: discount, diffNote: diff || discount ? note.slice(0, 300) : null, checkedBy: actor.id, checkedAt: now })
      .returning({ id: apBill.id });
    if (discount) {
      // 음수 채무 한 줄: 계정은 고른 매입의 계정 비율대로 나눠 뺀다(월 마감 계정별 매입이 할인만큼 줄어듦)
      const split = splitByShare(picked.flatMap((x) => (x.split.length ? x.split : [{ category: x.category, won: x.amountWon }])), -discount);
      const trade = picked.filter((x) => x.kind === "trade").reduce((a, x) => a + x.amountWon, 0) * 2 >= ourWon;
      await tx.insert(payable).values({
        kind: trade ? "trade" : "other",
        supplierId: s.id,
        payeeName: s.name,
        sourceKind: "discount",
        sourceId: row.id,
        sourceNo: `청구서 ${input.billNo.trim().slice(0, 40) || input.billedOn}`,
        category: split[0]?.category ?? (picked.find((x) => x.amountWon > 0) ?? picked[0]).category,
        split,
        supplyWon: -disc.supply,
        vatWon: -disc.vat,
        amountWon: -discount,
        accruedOn: input.billedOn,
        dueOn: picked.map((x) => x.dueOn).sort()[0],
        payTerm: picked[0].payTerm,
        apBillId: row.id,
        createdAt: now,
      });
    }
    const done = await tx
      .update(payable)
      .set({ apBillId: row.id })
      .where(and(inArray(payable.id, picked.map((x) => x.id)), isNull(payable.apBillId)))
      .returning({ id: payable.id });
    if (done.length !== picked.length) throw new UserError("다른 사람이 먼저 대조했거나 결의했습니다. 화면을 새로 열어 다시 고르세요");
    await writeAudit(tx, { actorId: actor.id, action: "ap_bill.check", entityType: "ap_bill", entityId: row.id, after: { supplier: s.name, billNo: input.billNo || null, billedOn: input.billedOn, amount: input.amountWon, our: ourWon, discount, diff, note: diff || discount ? note : null, count: picked.length } });
    return row.id;
  });
  await db.update(apBill).set({ files: await saveFiles(id, actor, files, now) }).where(eq(apBill.id, id));
  return { id, supplierName: s.name, count: picked.length, ourWon, diff, discount };
}

/** 확인 취소(묶인 채무가 아직 결의 전일 때만): 채무는 다시 '대조 전' */
export async function cancelApBill(db: Db, actor: Actor, id: string, reason: string, now = new Date()) {
  if (!can(actor, "expense.draft")) throw new UserError("매입처 청구서 대조는 지급 결의를 쓰는 사람(공장장·회계 담당·대표)이 합니다");
  const [b] = await db.select().from(apBill).where(eq(apBill.id, id));
  if (!b || b.cancelledAt) throw new UserError("없거나 이미 취소한 청구서 대조입니다");
  if (!reason.trim()) throw new UserError("취소 까닭을 적으세요");
  const items = (await listPayables(db, b.supplierId)).filter((x) => x.apBillId === id);
  if (items.some((x) => x.status !== "open")) throw new UserError("이 청구서로 이미 지급 결의를 썼습니다. 결의를 취소한 뒤에 대조를 취소하세요");
  await db.transaction(async (tx) => {
    // 이 청구서로 넣은 매입할인 줄은 지운다(다시 대조할 때 새로 적음)
    await tx.delete(payable).where(and(eq(payable.apBillId, id), eq(payable.sourceKind, "discount")));
    await tx.update(payable).set({ apBillId: null }).where(eq(payable.apBillId, id));
    await tx.update(apBill).set({ cancelledAt: now, cancelNote: reason.trim().slice(0, 200) }).where(eq(apBill.id, id));
    await writeAudit(tx, { actorId: actor.id, action: "ap_bill.cancel", entityType: "ap_bill", entityId: id, before: { billNo: b.billNo, amount: b.amountWon, count: items.length }, after: { reason: reason.trim() } });
  });
  return { supplierId: b.supplierId };
}
