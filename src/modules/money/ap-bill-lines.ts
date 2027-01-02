// 받은 청구서 대조에서 업체 청구서 파일을 올려 줄마다 맞춰 보기(대표 2027-01-02). 파일은 저장하지 않고 읽기만 한다.
// 읽는 파일: ① 업체 거래 내역·청구서 엑셀·CSV(거래보고로 지난 매입 넣기와 같은 읽기 readTradeGrid)
//            ①-2 부품 견적서 엑셀(차 한 대 = 시트 한 장, 품번·품명·수량·단가, bill-quote.ts)
//            ② 글자 든 청구서 PDF 중 아는 양식(부품 업체 '자동차 부품납품 및 대금청구서', bill-pdf.ts). 사진·스캔 PDF는 못 읽는다.
import { and, eq, inArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import { payable, purchaseLine, purchaseOrder, purchaseReturn, repairOrder, stockItem, supplierPrice, vehicle } from "@/db/schema";
import { readSheet, readXlsxSheets, SheetError, sheetFormat } from "@/modules/bank/sheet-read";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { UserError } from "@/modules/platform/errors";
import { pdfRows } from "@/modules/platform/pdf-text";
import { planFills, type DupGroup, type FillPlan } from "@/modules/purchase/bill-fill";
import { readBillPdf } from "@/modules/purchase/bill-pdf";
import { readPartQuote } from "@/modules/purchase/bill-quote";
import { readTradeGrid } from "@/modules/purchase/trade-rules";
import { matchBill, type AppLine, type BillLine, type MatchRow } from "./bill-match";

type Actor = { id: string; roles: readonly Role[] };
type Read = { bill: BillLine[]; supply: number; vat: number | null; total: number | null; skipped: number; vatIn?: boolean; cancelled: number };

const isPdf = (b: Uint8Array) => b.length > 5 && Buffer.from(b.subarray(0, 5)).toString("latin1") === "%PDF-";

/** 한 증표 안 같은 단가 줄(좌·우처럼 나눠 적은 같은 부품)은 한 줄로 합친다. 앱은 보통 '수량 2'로 적는다 */
export function mergeSlipLines(bill: BillLine[]): BillLine[] {
  const out: BillLine[] = [];
  for (const b of bill) {
    const same = b.slip ? out.find((o) => o.slip === b.slip && o.unitWon === b.unitWon && Math.sign(o.qty) === Math.sign(b.qty)) : undefined;
    if (!same) out.push({ ...b });
    else {
      same.qty += b.qty;
      same.amountWon += b.amountWon;
      if (same.name !== b.name) same.name = `${same.name} / ${b.name}`;
      // 좌·우처럼 부품번호가 다른 줄을 합쳤으면 번호 하나로 정할 수 없다(번호를 채우지 않음)
      if ((same.partNo ?? "") !== (b.partNo ?? "")) same.partNo = null;
    }
  }
  return out;
}

/** 같은 차·부품번호·단가로 팔고 바로 반품한 짝(+1·−1)은 서로 지운다(업체 청구서의 판매·반품·재판매 줄) */
export function dropOffsets(bill: BillLine[]): { bill: BillLine[]; cancelled: number } {
  const gone = new Set<number>();
  bill.forEach((b, i) => {
    if (b.qty >= 0 || gone.has(i)) return;
    const j = bill.findIndex((c, k) => k !== i && !gone.has(k) && c.qty === -b.qty && c.unitWon === b.unitWon && (c.plate ?? "") === (b.plate ?? "") && (c.partNo ?? c.name) === (b.partNo ?? b.name));
    if (j >= 0) gone.add(i).add(j);
  });
  return { bill: bill.filter((_, i) => !gone.has(i)), cancelled: gone.size };
}

async function readBillFile(bytes: Uint8Array, fileName: string): Promise<Read> {
  if (isPdf(bytes)) {
    let rows;
    try {
      rows = await pdfRows(bytes);
    } catch {
      throw new UserError("PDF를 열지 못했습니다. 암호가 걸렸거나 깨진 파일인지 확인해 주세요");
    }
    if (!rows.length) throw new UserError("PDF에 글자가 없습니다(스캔·사진 PDF). 업체에 엑셀이나 글자 든 PDF로 달라고 하거나, 합계만 맞춰 대조하세요");
    const p = readBillPdf(rows);
    if (!p || !p.lines.length) throw new UserError("아직 모르는 PDF 양식입니다. 합계만 맞춰 대조하고, 이 양식을 읽게 해 달라고 알려 주세요");
    const all: BillLine[] = p.lines.map((l) => ({ on: l.on, name: l.name, qty: l.qty, unitWon: l.unitWon, amountWon: l.amountWon, plate: l.plate, partNo: l.partNo, slip: l.slip }));
    const off = dropOffsets(all);
    const bill = mergeSlipLines(off.bill);
    const cancelled = off.cancelled;
    const total = p.totalWon ?? all.reduce((s, b) => s + b.amountWon, 0);
    const supply = Math.round(total / 1.1);
    return { bill, supply, vat: total - supply, total, skipped: 0, vatIn: true, cancelled };
  }
  if (!sheetFormat(bytes)) throw new UserError("사진은 줄을 읽을 수 없습니다. 업체에 엑셀이나 PDF(글자 든 것)로 달라고 하거나, 합계만 맞춰 대조하세요");
  let read;
  try {
    read = readTradeGrid(readSheet(bytes, fileName));
  } catch (e) {
    if (e instanceof SheetError) throw new UserError(`청구서 파일을 읽지 못했습니다: ${e.message}`);
    throw e;
  }
  const bill: BillLine[] = read.days.flatMap((d) => d.lines.map((l) => ({ on: d.date, name: l.name, qty: l.qty, unitWon: l.unitWon, amountWon: l.amountWon })));
  if (!bill.length && bytes[0] === 0x50 && bytes[1] === 0x4b) {
    // 날짜 칸 없는 부품 견적서(스타파츠): 시트마다 차 한 대
    const q = readPartQuote(readXlsxSheets(bytes));
    if (q) {
      const qb: BillLine[] = q.lines.map((l) => ({ ...l }));
      const supply = q.supplyWon ?? qb.reduce((s, b) => s + b.amountWon, 0);
      return { bill: qb, supply, vat: q.vatWon, total: null, skipped: 0, vatIn: q.vatIn, cancelled: 0 };
    }
  }
  const supply = read.readSupplyWon ?? bill.reduce((s, b) => s + b.amountWon, 0);
  return { bill, supply, vat: read.readVatWon, total: null, skipped: read.skipped, cancelled: 0 };
}

export async function compareBillFile(
  db: Db,
  actor: Actor,
  i: { supplierId: string; payableIds: string[]; bytes: Uint8Array; fileName: string },
): Promise<{ rows: MatchRow[]; billSupply: number; billVat: number | null; billTotal: number | null; appSupply: number; skipped: number; cancelled: number; plans: FillPlan[]; dups: DupGroup[] }> {
  if (!can(actor, "expense.draft")) throw new UserError("매입처 청구서 대조는 지급 결의를 쓰는 사람(공장장·회계 담당·대표)이 합니다");
  if (!i.bytes.length) throw new UserError("파일을 골라 주세요");
  if (i.bytes.length > 15 * 1024 * 1024) throw new UserError("파일이 너무 큽니다(15MB 까지)");
  const read = await readBillFile(i.bytes, i.fileName);
  if (!read.bill.length) throw new UserError("청구서에서 품명·수량·단가 줄을 찾지 못했습니다");

  const ps = i.payableIds.length ? await db.select().from(payable).where(and(eq(payable.supplierId, i.supplierId), inArray(payable.id, i.payableIds))) : [];
  const app: AppLine[] = [];
  const poIds = [...new Set(ps.filter((p) => p.sourceKind === "po").map((p) => p.sourceId))];
  const poOn = new Map<string, string>();
  for (const p of ps) if (p.sourceKind === "po" && (!poOn.has(p.sourceId) || p.accruedOn < poOn.get(p.sourceId)!)) poOn.set(p.sourceId, p.accruedOn);
  const plateOf = async (roIds: (string | null)[]) => {
    const ids = [...new Set(roIds.filter((x): x is string => !!x))];
    const rs = ids.length ? await db.select({ id: repairOrder.id, plate: vehicle.plateNo }).from(repairOrder).innerJoin(vehicle, eq(vehicle.id, repairOrder.vehicleId)).where(inArray(repairOrder.id, ids)) : [];
    return new Map(rs.map((r) => [r.id, r.plate]));
  };
  if (poIds.length) {
    const pos = await db.select({ id: purchaseOrder.id, docNo: purchaseOrder.docNo, ro: purchaseOrder.repairOrderId }).from(purchaseOrder).where(inArray(purchaseOrder.id, poIds));
    const plates = await plateOf(pos.map((o) => o.ro));
    const po = new Map(pos.map((o) => [o.id, o]));
    const ls = await db.select().from(purchaseLine).where(inArray(purchaseLine.orderId, poIds));
    // 부품번호·업체 품명 채우기용: 품목 이름·부품번호, 이 업체 단가표의 업체 품명
    const itemIds = [...new Set(ls.map((l) => l.stockItemId).filter((x): x is string => !!x))];
    const its = itemIds.length ? await db.select({ id: stockItem.id, name: stockItem.name, partNo: stockItem.partNo }).from(stockItem).where(inArray(stockItem.id, itemIds)) : [];
    const sps = itemIds.length ? await db.select({ itemId: supplierPrice.itemId, supName: supplierPrice.supName }).from(supplierPrice).where(and(eq(supplierPrice.supplierId, i.supplierId), inArray(supplierPrice.itemId, itemIds))) : [];
    const itemOf = new Map(its.map((x) => [x.id, x]));
    const supNameOf = new Map(sps.map((x) => [x.itemId, x.supName]));
    for (const l of ls) {
      const q = l.receivedQty - l.rejectedQty;
      if (q <= 0) continue;
      const o = po.get(l.orderId);
      app.push({ id: l.id, lineId: l.id, on: poOn.get(l.orderId)!, name: l.name, qty: q, unitWon: l.unitWon, amountWon: q * l.unitWon, docNo: o?.docNo ?? "", kind: "po", plate: o?.ro ? (plates.get(o.ro) ?? null) : null, itemId: l.stockItemId, itemName: l.stockItemId ? (itemOf.get(l.stockItemId)?.name ?? null) : null, itemPartNo: l.stockItemId ? (itemOf.get(l.stockItemId)?.partNo ?? null) : null, supName: l.stockItemId ? (supNameOf.get(l.stockItemId) ?? null) : null });
    }
  }
  const retIds = ps.filter((p) => p.sourceKind === "return").map((p) => p.sourceId);
  if (retIds.length) {
    const rs = await db.select({ id: purchaseReturn.id, docNo: purchaseReturn.docNo, lines: purchaseReturn.lines, ro: purchaseReturn.repairOrderId }).from(purchaseReturn).where(inArray(purchaseReturn.id, retIds));
    const plates = await plateOf(rs.map((r) => r.ro));
    for (const r of rs) {
      const on = ps.find((p) => p.sourceId === r.id)!.accruedOn;
      r.lines.forEach((l, k) => app.push({ id: `${r.id}:${k}`, lineId: null, on, name: l.name, qty: -l.qty, unitWon: l.unitWon, amountWon: -l.qty * l.unitWon, docNo: r.docNo, kind: "return", plate: r.ro ? (plates.get(r.ro) ?? null) : null }));
    }
  }
  for (const p of ps.filter((x) => x.sourceKind !== "po" && x.sourceKind !== "return")) app.push({ id: p.id, lineId: null, on: p.accruedOn, name: p.sourceNo, qty: 1, unitWon: p.supplyWon, amountWon: p.supplyWon, docNo: p.sourceNo, kind: "other" });

  const rows = matchBill(app, read.bill, { vatIn: read.vatIn });
  const fill = planFills(rows);
  return {
    rows,
    plans: fill.plans,
    dups: fill.dups,
    billSupply: read.supply,
    billVat: read.vat,
    billTotal: read.total,
    appSupply: app.reduce((s, a) => s + a.amountWon, 0),
    skipped: read.skipped,
    cancelled: read.cancelled,
  };
}
