// 업체 청구서 PDF(글자 든 것) 줄 읽기(대표 2027-01-02). 지금 아는 양식: 부품 업체 '자동차 부품납품 및 대금청구서'(태양상사 등).
// 증표 줄(순번·증표번호·차량번호·판매일자) 아래 부품 줄(부품번호·부품명·수량·단가·금액). 부품명·부품번호는 꺾여 부품 줄 위아래에 나뉘어 찍힌다.
// 칸 자리는 머리글(증표번호·부품번호·부품명·차량번호·수량)의 x로 정한다. 단가·금액은 이 양식에선 부가세 포함.
import type { PdfRow } from "@/modules/platform/pdf-text";

export type PdfBillLine = { on: string; name: string; qty: number; unitWon: number; amountWon: number; plate: string | null; partNo: string | null; slip: string };
export type PdfBill = { lines: PdfBillLine[]; totalWon: number | null; supplierName: string | null };

const NUM = /^-?[\d,]+$/;
const won = (s: string) => Number(s.replace(/,/g, ""));
const SLIP = /^\d-\d{6}-\d{5}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
export const PLATE = /^\d{2,3}[가-힣]\d{4}$/;
const bare = (s: string) => s.replace(/\s/g, "");

const headX = (rows: PdfRow[], word: string) => {
  for (const r of rows) for (const it of r.items) if (bare(it.s) === word) return it.x;
  return null;
};

/** 양식을 모르면 null */
export function readBillPdf(rows: PdfRow[]): PdfBill | null {
  const xQty = headX(rows, "수량");
  const xName = headX(rows, "부품명");
  const xSlip = headX(rows, "증표번호");
  const xPart = headX(rows, "부품번호");
  if (xQty == null || xName == null || xSlip == null || xPart == null) return null;
  // 부품명은 머리글보다 왼쪽(차량번호 칸)부터, 부품번호는 그 앞 'H 87731…'처럼 종류 글자부터 찍힌다
  const nameFrom = Math.min(xName, headX(rows, "차량번호") ?? xName) - 30;
  const partFrom = xPart - 25;
  let totalWon: number | null = null;
  let supplierName: string | null = null;
  for (const r of rows) {
    const i = r.items.findIndex((it) => bare(it.s) === "총금액");
    if (i >= 0 && totalWon == null && r.items[i + 1] && NUM.test(bare(r.items[i + 1].s))) totalWon = won(bare(r.items[i + 1].s));
    const j = r.items.findIndex((it) => /^상?\s*호\s*:$/.test(it.s.trim()));
    if (j >= 0 && !supplierName && r.items[j + 1]) supplierName = r.items[j + 1].s.trim();
  }
  type Item = { page: number; y: number; part: string | null; qty: number; unit: number; amount: number; name: { y: number; s: string }[]; slip: string; on: string; plate: string | null };
  type Bit = { page: number; y: number; s: string };
  const items: Item[] = [];
  const names: Bit[] = [];
  const parts: Bit[] = [];
  let slip = "";
  let on = "";
  let plate: string | null = null;
  for (const r of rows) {
    const slipIt = r.items.find((it) => SLIP.test(bare(it.s)) && Math.abs(it.x - xSlip) < 25);
    if (slipIt) {
      slip = bare(slipIt.s);
      on = r.items.map((it) => bare(it.s)).find((s) => DATE.test(s)) ?? on;
      plate = r.items.map((it) => bare(it.s)).find((s) => PLATE.test(s)) ?? null;
      continue;
    }
    if (!slip) continue;
    const nums = r.items.filter((it) => it.x >= xQty - 8 && NUM.test(bare(it.s))).map((it) => won(bare(it.s)));
    const txt = r.items.filter((it) => it.x >= nameFrom && it.x < xQty - 8 && !NUM.test(bare(it.s)));
    const partIt = r.items.find((it) => it.x >= partFrom && it.x < nameFrom);
    // 부품 칸에 '종류 부품번호 부품명'이 한 글자로 붙어 찍힌 줄(예: 'H 878172H000AS 러버 씰')
    let extra: string | null = null;
    let part: string | null = null;
    if (partIt) {
      // 부품번호 뒤 '-A'·'-D'(도색 표시)는 번호가 아니라 종류 표시라 뗀다(예: 'H 87751B1001-D' + 부품명 '도색)몰딩…')
      const m = partIt.s.trim().match(/^(?:[A-Z]\s+)?([0-9A-Z]+)(?:-[A-Z])?(?:\s+(.+))?$/);
      // 종류 글자 한 자('S')만 꺾여 내려온 줄은 부품번호가 아니다
      if (m && !/^[A-Z]$/.test(m[1])) [part, extra] = [m[1], m[2] ?? null];
    }
    const [q, u, a] = nums;
    if (nums.length >= 3 && q !== 0 && Math.abs(q * u - a) <= 1) {
      const name = [...(extra ? [{ y: r.y, s: extra }] : []), ...txt.map((t) => ({ y: r.y, s: t.s }))];
      items.push({ page: r.page, y: r.y, part, qty: q, unit: u, amount: a, name, slip, on, plate });
      continue;
    }
    if (part) parts.push({ page: r.page, y: r.y, s: part });
    if (extra) names.push({ page: r.page, y: r.y, s: extra });
    for (const t of txt) names.push({ page: r.page, y: r.y, s: t.s });
  }
  const near = (b: Bit) => {
    let best: Item | null = null;
    for (const it of items) if (it.page === b.page && it.slip && Math.abs(it.y - b.y) < 12 && (!best || Math.abs(it.y - b.y) < Math.abs(best.y - b.y))) best = it;
    return best;
  };
  // 부품번호: 줄에 없으면 가장 가까운 것, 있으면 꺾여 내려온 끝자리(예: 87751C1500PG + 9)를 잇는다
  for (const p of parts.sort((x, y) => y.y - x.y)) {
    const it = near(p);
    if (!it) continue;
    if (!it.part) it.part = p.s;
    else if (p.y < it.y && p.s.length <= 4) it.part += p.s;
  }
  for (const n of names) near(n)?.name.push(n);
  const lines: PdfBillLine[] = items.map((it) => ({
    on: it.on,
    // 꺾인 조각을 위→아래로 붙임(조각 끝에 빈칸이 있으면 낱말 끝)
    name: it.name
      .sort((x, y) => y.y - x.y)
      .map((n) => n.s)
      .join("")
      .replace(/\s+/g, " ")
      .trim(),
    qty: it.qty,
    unitWon: it.unit,
    amountWon: it.amount,
    plate: it.plate,
    partNo: it.part,
    slip: it.slip,
  }));
  return { lines, totalWon, supplierName };
}
