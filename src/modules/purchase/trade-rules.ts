// 업체 '기간별 거래보고'(거래 장부) 읽기 규칙 — 데이터베이스 없는 순수 함수(대표 2026-12-15 "이 내용 품목 등록하고 해당 날짜로 발주서 작성과 입고된 것으로").
// 업체 장부 프로그램이 내보낸 표: 날짜 · 구분(출고·반입…) · 계정과목 · 적요(품명) · 수량 · 단가 · 금액 · 세액 · 거래금액 · 결제액 · 잔액.
// 날짜는 그날 첫 줄에만 적혀 있고 아래 줄은 비어 있다(위 날짜를 이어 씀). 맨 아래 '입고금액계·출고금액계' 줄은 합계.
// 업체 쪽 '출고'가 우리 쪽 매입이다. 반입·반출(반품)은 읽지 않고 건너뛴 줄로 센다.
import type { Cell, Grid } from "@/modules/bank/sheet-read";
import { toNumber } from "./quote-rules";
import { josa } from "@/modules/platform/josa";

/** free: 업체가 값 없이 준 줄(금액 0원·'서비스'). unitWon 0, listWon 은 표에 적힌 단가(새 품목 단가로만 씀) */
export type TradeLine = { name: string; qty: number; unitWon: number; listWon: number; amountWon: number; vatWon: number | null; free: boolean };
export type TradeDay = { date: string; lines: TradeLine[]; readTotalWon: number | null };
export type TradeRead = {
  supplierName: string | null;
  days: TradeDay[];
  /** 표 아래 합계 줄(업체 쪽 출고금액계·출고세액계) */
  readSupplyWon: number | null;
  readVatWon: number | null;
  /** 반품·수량 없음 등 읽지 않은 줄 수 */
  skipped: number;
  /** 줄마다 금액·세액이 맞지 않는 곳(넣기는 막지 않고 확인 화면에 알린다) */
  issues: TradeIssue[];
};
export type TradeIssue = { date: string; name: string | null; msg: string };
const wonTxt = (n: number) => `${n.toLocaleString("ko-KR")}원`;

const squash = (c: Cell) => String(c ?? "").replace(/\s+/g, "");
const text = (c: Cell) => String(c ?? "").replace(/\s+/g, " ").trim();

const HEAD_DATE = /^(날짜|일자|거래일|거래일자|전표일자)$/;
const HEAD_NAME = /^(적요|품명|품목|품목명|상품명|품명및규격|적요\/품목명|품목명\/적요|적요\/품명|품명\/규격|품목\/규격)$/;
const HEAD_KIND = /^(구분|거래구분)$/;
const HEAD_QTY = /^(수량)$/;
const HEAD_PRICE = /^(단가)$/;
const HEAD_AMOUNT = /^(금액|공급가액|공급가)$/;
const HEAD_VAT = /^(세액|부가세)$/;
const HEAD_TOTAL = /^(거래금액|합계|합계금액)$/;
const HEAD_SPEC = /^(규격|사양)$/;
/** 단위 칸(17L·0.9L·1/2Q처럼 숫자 있는 용량이면 품명 뒤에 붙인다. EA·개 같은 낱말은 안 붙임) */
const HEAD_UNIT = /^(단위)$/;
/** 업체 쪽 반입·반품(우리가 돌려준 것): 같은 품명 산 줄에서 수량을 뺀다 */
const RETURN_KIND = /^(반입|반품|매출반품|반출)$/;
/** 규격 칸에 단위만 적힌 것은 품명에 붙이지 않는다 */
const UNIT_ONLY = /^(개|ea|set|세트|셋트|박스|box|통|롤|장|매)$/i;
/** 날마다 합계 줄('[일계]'·'일계'·'소계')과 전체 합계 줄('[전체합계]'·'총계'). 이름 칸 뒤 숫자 = 금액, 세액 */
const DAY_SUM = /^\[?(일계|일합계|일소계|소계)\]?$/;
const ALL_SUM = /^\[?(전체합계|총합계|합계|총계)\]?$/;
/** 매입으로 읽는 구분(업체 쪽 출고·판매·매출). 비어 있으면 매입으로 본다 */
const BUY_KIND = /^(출고|매출|판매|납품)$/;

/** 날짜 칸: 2026-11-17 · 2026.11.17 · 2026/11/17 · 엑셀 날짜 숫자 */
export function cellDate(c: Cell): string | null {
  if (typeof c === "number" && c > 30000 && c < 80000) {
    const d = new Date(Date.UTC(1899, 11, 30) + Math.round(c) * 86400000);
    return d.toISOString().slice(0, 10);
  }
  const m = text(c).match(/^(\d{4})[-./년 ]\s*(\d{1,2})[-./월 ]\s*(\d{1,2})/);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

function findHeader(grid: Grid) {
  for (let r = 0; r < Math.min(grid.length, 30); r++) {
    const row = grid[r].map(squash);
    const at = (re: RegExp) => row.findIndex((c) => re.test(c));
    const date = at(HEAD_DATE);
    const name = at(HEAD_NAME);
    const qty = at(HEAD_QTY);
    const price = at(HEAD_PRICE);
    if (date >= 0 && name >= 0 && qty >= 0 && price >= 0) return { row: r, date, name, qty, price, kind: at(HEAD_KIND), amount: at(HEAD_AMOUNT), vat: at(HEAD_VAT), total: at(HEAD_TOTAL), spec: at(HEAD_SPEC), unit: at(HEAD_UNIT) };
  }
  return null;
}

/** 표 위쪽에서 업체 이름: 제목('거래보고')·우리 장부 이름('장부명')·기간 줄을 뺀 첫 글 */
function findSupplier(grid: Grid, headRow: number): string | null {
  // '거래처명' 칸이 있는 표(업체의 거래처별 매출 현황)는 그 칸 값이 우리 쪽 이름이라 업체 이름에서 뺀다
  const cust = grid[headRow].map(squash).findIndex((c) => /^(거래처명|거래처|상호)$/.test(c));
  const ours = new Set(cust >= 0 ? grid.slice(headRow + 1).map((row) => squash(row[cust] ?? null)).filter(Boolean) : []);
  for (let r = 0; r < headRow; r++)
    for (const c of grid[r]) {
      const t = text(c);
      if (!t || ours.has(t.replace(/\s+/g, "")) || /거래\s*보고|거래\s*장부|거래\s*내역|장부명|보고\s*기간|기간|현황|^<.*>$|^상호|^\d/.test(t)) continue;
      return t.replace(/^(상호|업체|거래처)\s*[:：]\s*/, "") || null;
    }
  return null;
}

/** 업체 거래보고 표 → 날짜별 매입 줄 */
export function readTradeGrid(grid: Grid): TradeRead {
  const h = findHeader(grid);
  if (!h) return { supplierName: null, days: [], readSupplyWon: null, readVatWon: null, skipped: 0, issues: [] };
  const days: TradeDay[] = [];
  const issues: TradeIssue[] = [];
  let skipped = 0;
  let readSupplyWon: number | null = null;
  let readVatWon: number | null = null;
  let date: string | null = null;
  let kind = "";
  const returns: { date: string; name: string; qty: number }[] = [];
  for (let r = h.row + 1; r < grid.length; r++) {
    const row = grid[r];
    // 합계 줄: '출고금액계 3,269,000 · 출고세액계 326,900'처럼 이름 칸 바로 뒤 숫자
    const sums = row.map(squash);
    // '[일계] 2,496,000 249,600' → 그날 합계(금액+세액), '[전체합계] …' → 업체 쪽 전체 합계
    const at = sums.findIndex((c) => DAY_SUM.test(c) || ALL_SUM.test(c));
    if (at >= 0) {
      const [amt, vat] = row
        .slice(at + 1)
        .map(toNumber)
        .filter((n): n is number => n != null);
      if (amt != null && DAY_SUM.test(sums[at])) {
        const last = days.find((x) => x.date === date);
        if (last) last.readTotalWon = amt + (vat ?? Math.round(amt * 0.1));
      } else if (amt != null) {
        readSupplyWon = amt;
        readVatWon = vat ?? null;
      }
      continue;
    }
    if (sums.some((c) => /금액계|세액계|합계$|소계$|^합계|^총계/.test(c))) {
      sums.forEach((c, i) => {
        const v = row.slice(i + 1).map(toNumber).find((n) => n != null) ?? null;
        if (/^(출고|매출|판매)금액계$/.test(c)) readSupplyWon = v;
        if (/^(출고|매출|판매)세액계$/.test(c)) readVatWon = v;
      });
      continue;
    }
    const d = cellDate(row[h.date] ?? null);
    if (d) {
      date = d;
      kind = h.kind >= 0 ? squash(row[h.kind] ?? null) : "";
    }
    const base = text(row[h.name] ?? null);
    // 규격(1500mm·900mm처럼 같은 품명 다른 물건)은 품명 뒤에 붙여 다른 품목으로 본다
    const spec = h.spec >= 0 ? text(row[h.spec] ?? null) : "";
    const size = h.unit >= 0 ? text(row[h.unit] ?? null) : "";
    let name = base && spec && !UNIT_ONLY.test(spec) && !base.includes(spec) ? `${base} ${spec}` : base;
    if (name && size && /\d/.test(size) && !name.includes(size)) name = `${name} ${size}`;
    if (!name || !date) continue;
    const qty = toNumber(row[h.qty] ?? null);
    // 업체 쪽 그날 전표 합계(거래금액): 한 날짜에 전표가 여럿이면 더한다(반품 전표는 빼는 값)
    const dayOf = () => {
      let day = days.find((x) => x.date === date);
      if (!day) days.push((day = { date: date!, lines: [], readTotalWon: null }));
      return day;
    };
    if (d && h.total >= 0) {
      const t = toNumber(row[h.total] ?? null);
      if (t != null && (t !== 0 || dayOf().readTotalWon != null)) dayOf().readTotalWon = (dayOf().readTotalWon ?? 0) + t;
    }
    if ((kind && RETURN_KIND.test(kind)) || (qty != null && qty < 0)) {
      if (qty && Number.isInteger(Math.abs(qty))) returns.push({ date, name, qty: Math.abs(qty) });
      else skipped++;
      continue;
    }
    if (kind && !BUY_KIND.test(kind)) {
      skipped++;
      continue;
    }
    if (!qty || qty <= 0 || !Number.isInteger(qty)) {
      skipped++;
      continue;
    }
    const priceTxt = text(row[h.price] ?? null);
    const price = toNumber(row[h.price] ?? null);
    const amount = h.amount >= 0 ? toNumber(row[h.amount] ?? null) : null;
    // '서비스'처럼 값 없이 받은 물건, 단가는 있어도 금액이 0원인 물건(업체가 그냥 준 것)은 0원 줄로 남긴다(받은 기록은 있어야 하므로)
    const free = (price == null && amount == null && !!priceTxt) || amount === 0 || (amount == null && price === 0);
    const unitWon = free ? 0 : (price ?? (amount != null ? Math.round(amount / qty) : null));
    if (unitWon == null || unitWon < 0) {
      skipped++;
      continue;
    }
    // 금액·세액 검사: 금액 ≠ 수량×단가(1원 넘게), 세액 ≠ 금액의 10%(10원 넘게)
    const vatRead = h.vat >= 0 ? toNumber(row[h.vat] ?? null) : null;
    if (!free && amount != null && price != null && Math.abs(amount - qty * price) > 1) issues.push({ date, name, msg: `금액 ${wonTxt(amount)}${josa(wonTxt(amount), "이")} 수량×단가 ${wonTxt(qty * price)}${josa(wonTxt(qty * price), "과")} 다릅니다(수량×단가로 넣음)` });
    if (!free && amount != null && vatRead != null && Math.abs(vatRead - Math.round(amount * 0.1)) > 10) issues.push({ date, name, msg: `세액 ${wonTxt(vatRead)}${josa(wonTxt(vatRead), "이")} 금액의 10% ${wonTxt(Math.round(amount * 0.1))}${josa(wonTxt(Math.round(amount * 0.1)), "과")} 다릅니다` });
    const day = dayOf();
    day.lines.push({ name, qty, unitWon: Math.round(unitWon), listWon: Math.round(price ?? unitWon), amountWon: amount != null ? Math.round(amount) : Math.round(unitWon) * qty, vatWon: h.vat >= 0 ? toNumber(row[h.vat] ?? null) : null, free });
  }
  days.sort((a, b) => a.date.localeCompare(b.date));
  // 반품: 같은 품명을 그날 또는 그 전에 산 줄(가까운 날 먼저)에서 수량을 뺀다. 0이 되면 줄을 지운다
  const key = (n: string) => n.replace(/\s+/g, "").toLowerCase();
  for (const rt of returns) {
    let left = rt.qty;
    for (const day of [...days].reverse()) {
      if (day.date > rt.date || !left) continue;
      for (const l of [...day.lines].reverse()) {
        if (!left || key(l.name) !== key(rt.name)) continue;
        const take = Math.min(left, l.qty);
        l.qty -= take;
        l.amountWon = l.qty * l.unitWon;
        left -= take;
        issues.push({ date: rt.date, name: rt.name, msg: `반품 ${take}개를 ${day.date === rt.date ? "같은 날" : day.date} 산 줄에서 뺐습니다` });
      }
      day.lines = day.lines.filter((l) => l.qty > 0);
    }
    if (left) {
      skipped++;
      issues.push({ date: rt.date, name: rt.name, msg: `반품 ${left}개에 맞는 산 줄이 없어 넣지 않았습니다` });
    }
  }
  for (let i = days.length - 1; i >= 0; i--) if (!days[i].lines.length) days.splice(i, 1);
  return { supplierName: findSupplier(grid, h.row), days, readSupplyWon, readVatWon, skipped, issues };
}

/** 날짜별 합계(공급가·부가세는 공급가의 10%, 발주서 계산과 같게) */
export function dayTotals(day: TradeDay) {
  const supply = day.lines.reduce((a, l) => a + l.qty * l.unitWon, 0);
  const vat = Math.round(supply * 0.1);
  return { supply, vat, total: supply + vat };
}

// ── 새 품목 추천값(확인 화면에서 고칠 수 있음) ──

/** 도료 색 코드 품명(HM-·KS-·'노루)'·'프라임)')은 낱말과 상관없이 도료 */
const PAINT_CODE = /\b[HK][MS]-\d|^노루\)|^프라임\)/i;
const has = (name: string, words: string[]) => {
  const n = name.replace(/\s+/g, "").toLowerCase();
  return words.some((w) => w && n.includes(w.replace(/\s+/g, "").toLowerCase()));
};

/**
 * 공구(설비·공구 계정, 산 날 비용) / 소모품(작업 소모품 계정) / 도료(도료 계정).
 * 낱말은 설정 › 돈·구매 기준 › 품목 구분 낱말(대표 2026-12-16 "닳아서 교체하는 것은 다 소모품"). 소모품 낱말을 먼저 본다
 */
export function guessTradeUse(name: string, words: { consumable: string[]; paint: string[] }): "tool" | "consumable" | "paint" {
  if (has(name, words.consumable)) return "consumable";
  return PAINT_CODE.test(name) || has(name, words.paint) ? "paint" : "tool";
}

/** 품명 안의 단위 낱말: '1박스' → 박스, '셋트·세트' → 세트 */
export function guessTradeUnit(name: string): string {
  if (/박스|BOX/i.test(name)) return "박스";
  if (/셋트|세트|SET/i.test(name)) return "세트";
  return "개";
}
