// 업체 청구서 뒤 전자세금계산서(대표 결정 2026-12-05 "청구 발행 + 홈택스 엑셀"). 화면·서버·시험이 같이 쓴다(DB 없음).
// - 기한은 입금일이 아니라 공급한 날(출고일)로 정해진다: 월 합계는 공급한 달의 다음 달 10일(부가가치세법 제34조 ③).
//   그래서 입금을 기다리지 않고 '청구'로 낸다. 발행 전에 이미 다 받았으면 '영수'(설정 › 거래처 청구 '세금계산서 표시').
// - 월 합계는 한 달(1역월) 안의 공급만 묶는다. 청구 기간이 달을 넘으면(매월 25일 마감 등) 달마다 나눠 한 장씩 낸다.
//   작성일자 = 그 달 안에서 청구 기간이 끝나는 날(월 1일~말일이면 말일, 보름이면 15일·말일, 건별이면 출고일).
// - 홈택스 '전자(세금)계산서 일괄발급' 엑셀 양식: 1~5행 안내, 6행 머리줄, 7행부터 자료(최대 100건), 59칸.
import { writeXlsx } from "@/modules/platform/xlsx-write";
import { INVOICE_LEGAL_DAY, type InvoiceMark } from "./ledger-rules";

const dd = (n: number) => String(n).padStart(2, "0");
function lastDay(ym: string) {
  const [y, m] = ym.split("-").map(Number);
  return `${ym}-${dd(new Date(Date.UTC(y, m, 0)).getUTCDate())}`;
}
function nextYm(ym: string) {
  const [y, m] = ym.split("-").map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${dd(m + 1)}`;
}

/** 세금계산서 한 장(청구서 하나가 달을 넘으면 여러 장) */
export type InvoicePart = {
  /** 공급한 달 */
  ym: string;
  /** 작성일자 */
  writeDate: string;
  supplyWon: number;
  vatWon: number;
  totalWon: number;
  /** 묶인 출고 대수 */
  count: number;
  /** 법정 발급 기한(다음 달 10일) */
  legalDue: string;
  /** 설정 '늦어도 다음 달 ○일' */
  ownDue: string;
};

/** 청구서 줄(출고일·공급가·세액)을 공급한 달마다 세금계산서 한 장으로 나눈다. 오래된 달 먼저 */
export function invoiceParts(lines: { deliveredOn: string; supplyWon: number; vatWon: number }[], bill: { ym: string; periodTo?: string | null }, lastDayNum: number): InvoicePart[] {
  const by = new Map<string, { supply: number; vat: number; n: number; last: string }>();
  for (const l of lines) {
    const ym = l.deliveredOn.slice(0, 7);
    const g = by.get(ym) ?? { supply: 0, vat: 0, n: 0, last: l.deliveredOn };
    g.supply += l.supplyWon;
    g.vat += l.vatWon;
    g.n++;
    if (l.deliveredOn > g.last) g.last = l.deliveredOn;
    by.set(ym, g);
  }
  // 줄이 없으면(예전 청구서) 청구서 금액 없이 달만
  if (!by.size) by.set(bill.ym, { supply: 0, vat: 0, n: 0, last: lastDay(bill.ym) });
  const day = Math.min(Math.max(1, Math.round(lastDayNum)), INVOICE_LEGAL_DAY);
  return [...by.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([ym, g]) => {
      const end = lastDay(ym);
      // 청구 기간이 이 달 안에서 끝나면 그날, 아니면 이 달 말일. 뒤로 미룬 차(빼기)가 섞여도 출고한 달 말일을 넘지 않는다
      const pt = bill.periodTo && bill.periodTo.slice(0, 7) === ym && bill.periodTo >= g.last ? bill.periodTo : end;
      const n = nextYm(ym);
      return { ym, writeDate: pt > end ? end : pt, supplyWon: g.supply, vatWon: g.vat, totalWon: g.supply + g.vat, count: g.n, legalDue: `${n}-${dd(INVOICE_LEGAL_DAY)}`, ownDue: `${n}-${dd(day)}` };
    });
}

/** 청구서에 적힌 승인번호(달마다 나눠 냈으면 쉼표로 여러 개, 오래된 달 먼저) */
export const invoiceNos = (s: string | null | undefined) =>
  (s ?? "")
    .split(/[,\s]+/)
    .map((x) => x.trim())
    .filter(Boolean);
export const APPROVAL_NO = /^[0-9A-Za-z-]{8,40}$/;

/** 영수(01)·청구(02): 자동이면 발행 전에 다 받았을 때만 영수 */
export function invoiceMarkOf(setting: InvoiceMark, paidAll: boolean): "receipt" | "charge" {
  if (setting === "auto") return paidAll ? "receipt" : "charge";
  return setting;
}
export const MARK_LABEL = { receipt: "영수", charge: "청구" } as const;

/** 홈택스 엑셀 한 장에 들어가는 사업자 칸 */
export type TaxParty = { bizNo: string; name: string; ceo: string; address: string; bizType: string; bizItem: string; email: string };

/** 법정 필수(등록번호·상호·성명)가 비었는지. 빈 칸 이름 목록 */
export function missingParty(p: TaxParty, who: "공급자" | "공급받는자"): string[] {
  const out: string[] = [];
  if (p.bizNo.replace(/\D/g, "").length !== 10) out.push(`${who} 등록번호`);
  if (!p.name.trim()) out.push(`${who} 상호`);
  if (!p.ceo.trim()) out.push(`${who} 성명`);
  return out;
}

export type HometaxInvoice = {
  sup: TaxParty;
  buy: TaxParty;
  part: InvoicePart;
  mark: "receipt" | "charge";
  /** 품목 이름(예: 차량 외관 수리 12대) */
  item: string;
  /** 비고(청구서 번호·기간) */
  memo: string;
};

/** 홈택스 일괄발급 양식 머리줄 59칸(양식 6행 그대로) */
export const HOMETAX_HEADERS: string[] = [
  "전자(세금)계산서 종류 (01:일반, 02:영세율)",
  "작성일자",
  '공급자 등록번호 ("-" 없이 입력)',
  "공급자 종사업장번호",
  "공급자 상호",
  "공급자 성명",
  "공급자 사업장주소",
  "공급자 업태",
  "공급자 종목",
  "공급자 이메일",
  '공급받는자 등록번호 ("-" 없이 입력)',
  "공급받는자 종사업장번호",
  "공급받는자 상호",
  "공급받는자 성명",
  "공급받는자 사업장주소",
  "공급받는자 업태",
  "공급받는자 종목",
  "공급받는자 이메일1",
  "공급받는자 이메일2",
  "공급가액",
  "세액",
  "비고",
  ...[1, 2, 3, 4].flatMap((n) => [`일자${n} (2자리, 작성년월 제외)`, `품목${n}`, `규격${n}`, `수량${n}`, `단가${n}`, `공급가액${n}`, `세액${n}`, `품목비고${n}`]),
  "현금",
  "수표",
  "어음",
  "외상미수금",
  "영수(01),청구(02)",
];

const GUIDE = [
  "★실제 업로드할 DATA는 7행부터 입력하여야 합니다. 최대 100건까지 입력이 가능하나, 발급은 최대 10건씩 처리가 됩니다.(100건 초과 자료는 처리 안됨)",
  "★제이모터스 앱이 만든 파일입니다. 홈택스 › 전자(세금)계산서 › 발급 › 일괄발급 에서 이 파일을 올리고, 미리보기에서 금액·작성일자를 확인한 뒤 발급하세요.",
  "★공급받는자 등록번호·상호·성명은 고객 화면(업체 정보)에서, 공급자 칸은 설정 › 사업장 정보에서 옵니다.",
  "★발급한 뒤 홈택스 '매출 세금계산서 목록'을 엑셀로 내려받아 앱 회계 › 통장·홈택스 › 올리기에 넣으면 승인번호가 청구서에 저절로 들어갑니다.",
  "",
];

const digits = (s: string) => s.replace(/\D/g, "");

/** 세금계산서 한 장 → 양식 한 줄(59칸) */
export function hometaxRow(x: HometaxInvoice): (string | number | null)[] {
  const p = x.part;
  const row: (string | number | null)[] = [
    "01",
    p.writeDate.replaceAll("-", ""),
    digits(x.sup.bizNo),
    "",
    x.sup.name,
    x.sup.ceo,
    x.sup.address,
    x.sup.bizType,
    x.sup.bizItem,
    x.sup.email,
    digits(x.buy.bizNo),
    "",
    x.buy.name,
    x.buy.ceo,
    x.buy.address,
    x.buy.bizType,
    x.buy.bizItem,
    x.buy.email,
    "",
    p.supplyWon,
    p.vatWon,
    x.memo,
    // 품목 1줄: 작성일자의 일, 품목, 규격 없음, 수량 1, 단가 = 공급가액
    p.writeDate.slice(8, 10),
    x.item,
    "",
    1,
    p.supplyWon,
    p.supplyWon,
    p.vatWon,
    "",
    ...Array(24).fill(""),
    // 현금(통장 이체 포함)·수표·어음·외상미수금: 영수면 현금, 청구면 외상미수금
    x.mark === "receipt" ? p.totalWon : "",
    "",
    "",
    x.mark === "charge" ? p.totalWon : "",
    x.mark === "receipt" ? "01" : "02",
  ];
  return row;
}

/** 홈택스 일괄발급 엑셀(100건씩 시트를 나눔) */
export function hometaxXlsx(list: HometaxInvoice[]): Buffer {
  const chunks: HometaxInvoice[][] = [];
  for (let i = 0; i < Math.max(1, list.length); i += 100) chunks.push(list.slice(i, i + 100));
  return writeXlsx(
    chunks.map((c, i) => ({
      name: chunks.length > 1 ? `엑셀업로드양식${i + 1}` : "엑셀업로드양식",
      rows: [...GUIDE.map((g) => [g]), HOMETAX_HEADERS, ...c.map(hometaxRow)],
      header: true,
      headerRow: 5,
      widths: HOMETAX_HEADERS.map((h, k) => (k === 0 ? 14 : /상호|주소|품목\d$|비고|이메일/.test(h) ? 22 : 12)),
    })),
  );
}
