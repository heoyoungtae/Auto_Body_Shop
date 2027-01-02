// 부품 업체 '부품 견적서' 엑셀(스타파츠처럼 차 한 대 = 시트 한 장, 머리에 차량번호, 표에 품번·품명·수량·단가) 읽기.
// 받은 청구서 대조에서 청구서 대신 올린 견적서를 앱 입고 줄과 맞춰 보고, 품번을 품목 부품번호로 채우는 데 쓴다(대표 2027-01-02).
// 날짜 칸이 없어 줄 날짜는 비워 둔다(맞출 때 차량번호로만 본다). 순수 함수.
import type { Grid } from "@/modules/bank/sheet-read";

export type QuoteBillLine = { on: string; name: string; qty: number; unitWon: number; amountWon: number; plate: string | null; partNo: string | null; slip: string };
export type QuoteBill = { lines: QuoteBillLine[]; supplyWon: number | null; vatWon: number | null; vatIn: boolean | undefined };

const txt = (c: unknown) => (c == null ? "" : String(c).replace(/\u00a0/g, " ").trim());
const sq = (c: unknown) => txt(c).replace(/\s+/g, "");
const num = (c: unknown): number | null => {
  if (typeof c === "number") return Number.isFinite(c) ? c : null;
  const s = txt(c).replace(/[,원\s]/g, "");
  return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : null;
};

const H_PART = /^(품번|부품번호|품목번호|partno)$/i;
const H_NAME = /^(품명|부품명|품목명)$/;
const H_QTY = /^수량$/;
const H_PRICE = /단가/;
const H_AMOUNT = /(총)?(납품가|금액)/;

function readOne(name: string, grid: Grid): { lines: QuoteBillLine[]; supply: number | null; vat: number | null; vatIn: boolean | undefined } | null {
  let plate: string | null = null;
  for (let r = 0; r < Math.min(grid.length, 30); r++) {
    const row = grid[r] ?? [];
    const at = row.findIndex((c) => sq(c) === "차량번호");
    if (at >= 0) {
      const v = row.slice(at + 1).map(txt).find((s) => s);
      if (v) plate = v.replace(/\s+/g, "");
    }
    const head = row.map(sq);
    const part = head.findIndex((c) => H_PART.test(c));
    const nm = head.findIndex((c) => H_NAME.test(c));
    const qty = head.findIndex((c) => H_QTY.test(c));
    const price = head.findIndex((c) => H_PRICE.test(c));
    if (part < 0 || nm < 0 || qty < 0 || price < 0) continue;
    const amount = head.findIndex((c, i) => i !== price && H_AMOUNT.test(c));
    const vatIn = /별도/.test(head[price]) ? false : /포함/.test(head[price]) ? true : undefined;
    const lines: QuoteBillLine[] = [];
    let supply: number | null = null;
    let vat: number | null = null;
    for (let k = r + 1; k < grid.length; k++) {
      const x = grid[k] ?? [];
      const cells = x.map(sq);
      const label = cells.find((c) => c && num(c) == null) ?? "";
      const value = x.map(num).filter((n): n is number => n != null).pop() ?? null;
      if (/합계$|^공급가/.test(label)) {
        supply = value;
        continue;
      }
      if (/^부가세|^세액/.test(label)) {
        vat = value;
        continue;
      }
      const q = num(x[qty]);
      const u = num(x[price]);
      const n = txt(x[nm]);
      if (!n || q == null || q === 0 || u == null) continue;
      const amt = amount >= 0 ? (num(x[amount]) ?? Math.round(q * u)) : Math.round(q * u);
      lines.push({ on: "", name: n, qty: q, unitWon: Math.round(u), amountWon: Math.round(amt), plate, partNo: txt(x[part]) || null, slip: name });
    }
    return lines.length ? { lines, supply, vat, vatIn } : null;
  }
  return null;
}

/** 시트마다 견적서 한 장. 견적서 표가 하나도 없으면 null */
export function readPartQuote(sheets: { name: string; grid: Grid }[]): QuoteBill | null {
  const got = sheets.map((s) => readOne(s.name, s.grid)).filter((x): x is NonNullable<typeof x> => !!x);
  if (!got.length) return null;
  const lines = got.flatMap((g) => g.lines);
  const supplyWon = got.every((g) => g.supply != null) ? got.reduce((a, g) => a + g.supply!, 0) : null;
  const vatWon = got.every((g) => g.vat != null) ? got.reduce((a, g) => a + g.vat!, 0) : null;
  const modes = new Set(got.map((g) => g.vatIn));
  return { lines, supplyWon, vatWon, vatIn: modes.size === 1 ? got[0].vatIn : undefined };
}
