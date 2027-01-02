// 업체 청구서(거래 내역) 줄 ↔ 앱 입고 줄 맞춰 보기(대표 2027-01-02 "청구와 대조하는 기능"). 순수 함수.
// 맞추는 차례: ① 같은 날·같은 품명·같은 수량 ② 같은 품명·같은 수량, 날짜 3일 안 ③ 같은 날, 품명 한쪽이 다른 쪽을 품음
// ④ 같은 차량번호(숫자만 같아도)·같은 수량, 날짜 7일 안, 단가가 가장 가까운 것 ⑤ 한쪽에 차량번호가 없으면 날짜 3일 안·같은 수량·단가 5% 안
// (④⑤는 업체 품명이 우리 품명과 전혀 다른 부품 업체 청구서).
// 단가는 부가세 별도로 견준다. 청구서 전체를 보고 짝 지은 줄 대부분이 앱 단가 × 1.1 이면 부가세 포함 단가를 적는 업체로 보고
// 모든 줄을 1.1로 나눠 견준다(줄마다 따로 짐작하면 앱에 부가세 포함으로 잘못 넣은 단가를 '같음'으로 놓친다).

export type AppLine = { id: string; lineId: string | null; on: string; name: string; qty: number; unitWon: number; amountWon: number; docNo: string; kind: "po" | "return" | "other"; plate?: string | null };
export type BillLine = { on: string; name: string; qty: number; unitWon: number; amountWon: number; plate?: string | null; partNo?: string | null; slip?: string | null };
export type MatchState = "same" | "price" | "app_only" | "bill_only";
export type MatchRow = { state: MatchState; app: AppLine | null; bill: BillLine | null; /** 청구서 단가를 부가세 별도로 바꾼 값 */ billUnit: number | null; note: string | null };

export const MATCH_LABEL: Record<MatchState, string> = { same: "같음", price: "금액 다름", app_only: "앱에만", bill_only: "청구서에만" };

export const normItem = (s: string) =>
  s
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, "")
    .replace(/[\s·.,_\-/*()[\]]/g, "");

const plateKey = (s: string) => s.replace(/\s/g, "");
/** 차량번호 숫자만(업체가 한글 자리를 잘못 적은 것도 같은 차로: 123부6027 ↔ 123무6027) */
const plateNum = (s: string) => s.replace(/\D/g, "");
const dayGap = (a: string, b: string) => Math.abs((Date.parse(a) - Date.parse(b)) / 86400000);

/** vatIn: 청구서 양식이 부가세 포함 단가임을 이미 알면(부품 업체 청구서 PDF) 짐작하지 않고 그대로 쓴다 */
export function matchBill(app: AppLine[], bill: BillLine[], opts: { vatIn?: boolean } = {}): MatchRow[] {
  const freeApp = new Set(app.map((_, i) => i));
  const freeBill = new Set(bill.map((_, i) => i));
  const pairs: [number, number][] = [];
  /** score 가 있으면 맞는 것 중 가장 작은 것 */
  const pass = (ok: (a: AppLine, b: BillLine) => boolean, score?: (a: AppLine, b: BillLine) => number) => {
    for (const bi of [...freeBill]) {
      const b = bill[bi];
      const cand = [...freeApp].filter((i) => ok(app[i], b));
      const ai = score ? cand.sort((x, y) => score(app[x], b) - score(app[y], b))[0] : cand[0];
      if (ai == null) continue;
      freeApp.delete(ai);
      freeBill.delete(bi);
      pairs.push([ai, bi]);
    }
  };
  const sameName = (a: AppLine, b: BillLine) => normItem(a.name) === normItem(b.name);
  const sameQty = (a: AppLine, b: BillLine) => Math.abs(a.qty) === Math.abs(b.qty) && Math.sign(a.qty) === Math.sign(b.qty || 1);
  pass((a, b) => a.on === b.on && sameName(a, b) && sameQty(a, b));
  pass((a, b) => sameName(a, b) && sameQty(a, b) && dayGap(a.on, b.on) <= 3);
  pass((a, b) => {
    const x = normItem(a.name);
    const y = normItem(b.name);
    return a.on === b.on && x.length >= 2 && y.length >= 2 && (x.includes(y) || y.includes(x));
  });
  // 단가 견주기: 부가세 포함 양식을 알면 1.1로 나눈 값, 모르면 그대로와 1.1배 중 가까운 쪽
  const gapOf = (a: AppLine, b: BillLine) => {
    const u = a.unitWon || 1;
    return opts.vatIn ? Math.abs(b.unitWon / 1.1 - u) / u : Math.min(Math.abs(b.unitWon - u), Math.abs(b.unitWon / 1.1 - u)) / u;
  };
  const samePlate = (a: AppLine, b: BillLine) => !!a.plate && !!b.plate && (plateKey(a.plate) === plateKey(b.plate) || plateNum(a.plate) === plateNum(b.plate));
  pass((a, b) => samePlate(a, b) && sameQty(a, b) && dayGap(a.on, b.on) <= 7, gapOf);
  pass((a, b) => (!a.plate || !b.plate) && sameQty(a, b) && dayGap(a.on, b.on) <= 3 && gapOf(a, b) <= 0.05, gapOf);
  const exact = pairs.filter(([ai, bi]) => Math.abs(bill[bi].unitWon - app[ai].unitWon) <= 1).length;
  const withVat = pairs.filter(([ai, bi]) => Math.abs(bill[bi].unitWon - app[ai].unitWon) > 1 && Math.abs(bill[bi].unitWon - Math.round(app[ai].unitWon * 1.1)) <= 2).length;
  const vatIn = opts.vatIn ?? withVat > exact;
  const rows: MatchRow[] = pairs.map(([ai, bi]) => {
    const a = app[ai];
    const b = bill[bi];
    const billUnit = vatIn ? Math.round(b.unitWon / 1.1) : b.unitWon;
    let note: string | null = vatIn ? "청구서 단가는 부가세 포함" : null;
    if (a.plate && b.plate && plateKey(a.plate) !== plateKey(b.plate)) note = [note, `차량번호 청구서 ${b.plate}`].filter(Boolean).join(" · ");
    const qtyDiff = Math.abs(a.qty) !== Math.abs(b.qty);
    if (qtyDiff) note = `수량 다름(앱 ${a.qty} · 청구서 ${b.qty})`;
    // 부가세 포함 단가를 1.1로 나눈 값은 1원 안팎 어긋날 수 있다
    const same = !qtyDiff && Math.abs(billUnit - a.unitWon) <= (vatIn ? 2 : 1);
    return { state: same ? "same" : "price", app: a, bill: b, billUnit, note };
  });
  for (const i of freeApp) rows.push({ state: "app_only", app: app[i], bill: null, billUnit: null, note: null });
  for (const i of freeBill) rows.push({ state: "bill_only", app: null, bill: bill[i], billUnit: null, note: null });
  const key = (r: MatchRow) => `${r.app?.on ?? r.bill?.on ?? ""}${r.app?.docNo ?? ""}`;
  return rows.sort((x, y) => key(x).localeCompare(key(y)));
}
