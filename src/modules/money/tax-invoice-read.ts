// 지급 결의 때 세금계산서 파일 읽기(대표 2027-01-02 "세금계산서도 파일을 올려 금액을 읽게").
// 읽는 것: ① 전자세금계산서 XML(국세청 표준 전자세금계산서 양식, 홈택스·발급 회사에서 내려받음)
//          ② 홈택스 전자(세금)계산서 목록 엑셀·CSV(매입) — 통장·홈택스 올리기와 같은 읽기(mapSheet)
// 그림(화면 캡처·사진)과 PDF 는 글자를 읽을 수 없어 안내만 한다(금액은 손으로 적고, 파일은 증빙으로 붙임).
import { bizDigits } from "@/modules/bank/rules";
import { mapSheet, MapError } from "@/modules/bank/sheet-map";
import { decodeEntities, decodeText, readSheet, SheetError, sheetFormat } from "@/modules/bank/sheet-read";
import { UserError } from "@/modules/platform/errors";

export type ReadInvoice = {
  approvalNo: string | null;
  /** 작성일자 YYYY-MM-DD */
  on: string | null;
  supplyWon: number;
  vatWon: number;
  totalWon: number;
  sellerBizNo: string | null;
  sellerName: string | null;
};

const num = (s: string | null | undefined) => {
  const t = (s ?? "").replace(/[,\s]/g, "");
  if (!/^-?\d+(\.\d+)?$/.test(t)) return null;
  return Math.round(Number(t));
};
const ymd = (s: string | null | undefined) => {
  const d = (s ?? "").replace(/\D/g, "");
  return d.length >= 8 ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}` : null;
};

/** 이름공간 앞머리(ns:)를 무시하고 태그 안 글자를 꺼낸다 */
function tagText(xml: string, tag: string): string | null {
  const m = xml.match(new RegExp(`<(?:[\\w-]+:)?${tag}\\b[^>]*>([\\s\\S]*?)</(?:[\\w-]+:)?${tag}>`));
  if (!m) return null;
  return decodeEntities(m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")).trim() || null;
}
function block(xml: string, tag: string): string | null {
  const m = xml.match(new RegExp(`<(?:[\\w-]+:)?${tag}\\b[^>]*>([\\s\\S]*?)</(?:[\\w-]+:)?${tag}>`));
  return m ? m[1] : null;
}

/** 전자세금계산서 XML 한 장(여러 장이 이어져 있으면 모두) */
export function readTaxInvoiceXml(xml: string): ReadInvoice[] {
  const docs = xml.split(/<(?:[\w-]+:)?TaxInvoice(?=[\s>])/).slice(1);
  const out: ReadInvoice[] = [];
  for (const d of docs.length ? docs : [xml]) {
    const doc = block(d, "TaxInvoiceDocument") ?? d;
    const sum = block(d, "SpecifiedMonetarySummation") ?? d;
    const seller = block(d, "InvoicerParty") ?? "";
    const supply = num(tagText(sum, "ChargeTotalAmount"));
    const vat = num(tagText(sum, "TaxTotalAmount")) ?? 0;
    if (supply == null) continue;
    const total = num(tagText(sum, "GrandTotalAmount")) ?? supply + vat;
    out.push({
      approvalNo: tagText(doc, "IssueID"),
      on: ymd(tagText(doc, "IssueDateTime")),
      supplyWon: supply,
      vatWon: vat,
      totalWon: total,
      sellerBizNo: bizDigits(tagText(seller, "ID")) || null,
      sellerName: tagText(seller, "NameText"),
    });
  }
  return out;
}

const PICTURE = "화면 캡처·사진·PDF는 글자를 읽을 수 없습니다. 홈택스 › 전자(세금)계산서 › 목록조회(매입)에서 '엑셀 내려받기'로 받은 파일이나, 그 세금계산서의 XML 파일을 올려 주세요. 캡처·PDF는 아래 '증빙'에 붙이고 금액은 손으로 적어도 됩니다.";

/**
 * 파일 → 세금계산서 목록. shopBizNo: 우리 사업자번호(목록 엑셀에서 매입만 고르기).
 * 읽은 게 없으면 UserError.
 */
export function readTaxInvoiceFile(bytes: Uint8Array, fileName: string, opts: { shopBizNo?: string } = {}): ReadInvoice[] {
  if (!bytes.length) throw new UserError("파일을 골라 주세요");
  if (bytes.length > 15 * 1024 * 1024) throw new UserError("파일이 너무 큽니다(15MB 까지)");
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const head = b.subarray(0, 8);
  const isPic = (head[0] === 0x89 && head[1] === 0x50) || (head[0] === 0xff && head[1] === 0xd8) || head.subarray(0, 4).toString("latin1") === "RIFF" || head.subarray(0, 5).toString("latin1") === "%PDF-" || /\.(png|jpe?g|webp|gif|heic|pdf)$/i.test(fileName);
  if (isPic) throw new UserError(PICTURE);
  const text = /\.xml$/i.test(fileName) || /^\s*(<\?xml|<)/.test(decodeText(b.subarray(0, 400))) ? decodeText(b) : null;
  if (text && /TaxInvoice/.test(text)) {
    const xs = readTaxInvoiceXml(text);
    if (!xs.length) throw new UserError("XML에서 공급가액(ChargeTotalAmount)을 찾지 못했습니다. 전자세금계산서 XML 원본인지 확인해 주세요");
    return xs;
  }
  if (!sheetFormat(bytes)) throw new UserError(PICTURE);
  let rows;
  try {
    rows = mapSheet(readSheet(bytes, fileName), "tax", { shopBizNo: opts.shopBizNo }).rows;
  } catch (e) {
    if (e instanceof MapError || e instanceof SheetError) throw new UserError(`세금계산서 목록을 읽지 못했습니다: ${e.message}`);
    throw e;
  }
  const buys = rows.filter((r) => r.kind === "tax_buy");
  if (!buys.length) throw new UserError(rows.length ? "목록에 매입 세금계산서(공급받는자 = 우리 회사)가 없습니다. 홈택스에서 '매입'으로 조회해 내려받아 주세요" : "목록에서 세금계산서 줄을 찾지 못했습니다");
  return buys.map((r) => ({
    approvalNo: r.approvalNo,
    on: r.on,
    supplyWon: r.supplyWon ?? r.amountWon - (r.vatWon ?? 0),
    vatWon: r.vatWon ?? 0,
    totalWon: r.amountWon,
    sellerBizNo: r.partyBizNo,
    sellerName: r.party,
  }));
}

/**
 * 고를 차례: 이 업체(사업자번호 같음) 것만, 낼 돈(목표)에 가까운 것 먼저, 같으면 최근 것 먼저.
 * 업체 사업자번호가 없거나 맞는 게 없으면 전부(other = true).
 */
export function pickInvoices(list: ReadInvoice[], supplierBizNo: string | null | undefined, target: number): { items: ReadInvoice[]; other: boolean } {
  const bz = bizDigits(supplierBizNo);
  const mine = bz ? list.filter((x) => x.sellerBizNo === bz) : [];
  const use = mine.length ? mine : list;
  const items = [...use].sort((a, b) => Math.abs(a.totalWon - target) - Math.abs(b.totalWon - target) || (b.on ?? "").localeCompare(a.on ?? "")).slice(0, 20);
  return { items, other: !mine.length && !!bz };
}
