// 받은 청구서 대조에서 업체 청구서 파일을 올려 줄마다 맞춰 보기(대표 2027-01-02). 파일은 저장하지 않고 읽기만 한다.
// 읽는 파일: 업체 거래 내역·청구서 엑셀·CSV(거래보고로 지난 매입 넣기와 같은 읽기 readTradeGrid). PDF·사진은 못 읽는다.
import { and, eq, inArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import { payable, purchaseLine, purchaseOrder, purchaseReturn } from "@/db/schema";
import { readSheet, SheetError, sheetFormat } from "@/modules/bank/sheet-read";
import { can } from "@/modules/auth/permissions";
import type { Role } from "@/modules/auth/roles";
import { UserError } from "@/modules/platform/errors";
import { readTradeGrid } from "@/modules/purchase/trade-rules";
import { matchBill, type AppLine, type BillLine, type MatchRow } from "./bill-match";

type Actor = { id: string; roles: readonly Role[] };

export async function compareBillFile(db: Db, actor: Actor, i: { supplierId: string; payableIds: string[]; bytes: Uint8Array; fileName: string }): Promise<{ rows: MatchRow[]; billSupply: number; billVat: number | null; appSupply: number; skipped: number }> {
  if (!can(actor, "expense.draft")) throw new UserError("매입처 청구서 대조는 지급 결의를 쓰는 사람(공장장·회계 담당·대표)이 합니다");
  if (!i.bytes.length) throw new UserError("파일을 골라 주세요");
  if (i.bytes.length > 15 * 1024 * 1024) throw new UserError("파일이 너무 큽니다(15MB 까지)");
  if (!sheetFormat(i.bytes)) throw new UserError("PDF·사진은 줄을 읽을 수 없습니다. 업체에 엑셀(거래 내역·청구서)로 달라고 하거나, 합계만 맞춰 대조하세요");
  let read;
  try {
    read = readTradeGrid(readSheet(i.bytes, i.fileName));
  } catch (e) {
    if (e instanceof SheetError) throw new UserError(`청구서 파일을 읽지 못했습니다: ${e.message}`);
    throw e;
  }
  const bill: BillLine[] = read.days.flatMap((d) => d.lines.map((l) => ({ on: d.date, name: l.name, qty: l.qty, unitWon: l.unitWon, amountWon: l.amountWon })));
  if (!bill.length) throw new UserError("청구서에서 품명·수량·단가 줄을 찾지 못했습니다");

  const ps = i.payableIds.length ? await db.select().from(payable).where(and(eq(payable.supplierId, i.supplierId), inArray(payable.id, i.payableIds))) : [];
  const app: AppLine[] = [];
  const poIds = [...new Set(ps.filter((p) => p.sourceKind === "po").map((p) => p.sourceId))];
  const poOn = new Map<string, string>();
  for (const p of ps) if (p.sourceKind === "po" && (!poOn.has(p.sourceId) || p.accruedOn < poOn.get(p.sourceId)!)) poOn.set(p.sourceId, p.accruedOn);
  if (poIds.length) {
    const pos = await db.select({ id: purchaseOrder.id, docNo: purchaseOrder.docNo }).from(purchaseOrder).where(inArray(purchaseOrder.id, poIds));
    const no = new Map(pos.map((o) => [o.id, o.docNo]));
    const ls = await db.select().from(purchaseLine).where(inArray(purchaseLine.orderId, poIds));
    for (const l of ls) {
      const q = l.receivedQty - l.rejectedQty;
      if (q <= 0) continue;
      app.push({ id: l.id, lineId: l.id, on: poOn.get(l.orderId)!, name: l.name, qty: q, unitWon: l.unitWon, amountWon: q * l.unitWon, docNo: no.get(l.orderId) ?? "", kind: "po" });
    }
  }
  const retIds = ps.filter((p) => p.sourceKind === "return").map((p) => p.sourceId);
  if (retIds.length) {
    const rs = await db.select({ id: purchaseReturn.id, docNo: purchaseReturn.docNo, lines: purchaseReturn.lines }).from(purchaseReturn).where(inArray(purchaseReturn.id, retIds));
    for (const r of rs) {
      const on = ps.find((p) => p.sourceId === r.id)!.accruedOn;
      r.lines.forEach((l, k) => app.push({ id: `${r.id}:${k}`, lineId: null, on, name: l.name, qty: -l.qty, unitWon: l.unitWon, amountWon: -l.qty * l.unitWon, docNo: r.docNo, kind: "return" }));
    }
  }
  for (const p of ps.filter((x) => x.sourceKind !== "po" && x.sourceKind !== "return")) app.push({ id: p.id, lineId: null, on: p.accruedOn, name: p.sourceNo, qty: 1, unitWon: p.supplyWon, amountWon: p.supplyWon, docNo: p.sourceNo, kind: "other" });

  return {
    rows: matchBill(app, bill),
    billSupply: read.readSupplyWon ?? bill.reduce((s, b) => s + b.amountWon, 0),
    billVat: read.readVatWon,
    appSupply: app.reduce((s, a) => s + a.amountWon, 0),
    skipped: read.skipped,
  };
}
