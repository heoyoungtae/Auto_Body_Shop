// 거래명세서 엑셀: 테크베이 새 양식(2026-12 '헤이딜러_거래명세서 양식 도색')과 같은 칸·열 너비·합친 칸으로 만든다(A4 가로, 폭 한 장 맞춤).
// B~J 기본 칸(작업내용 I:J 합침) + K~Q 항목별 금액(도색·판금·복원·범퍼 오버홀·탈부착·부분도색·부품(또는 기타)) + R 항목 합계(=공급가액).
// 100대가 넘으면 '2쪽' 시트로 잇고, 총 청구금액·합계는 쪽마다 그 쪽 합, 마지막 쪽 아래 전체 합계를 한 줄 더 둔다.
import { zip } from "@/modules/platform/xlsx-write";
import { sumAmounts, TRADE_COLS, tradePages, type TradeRow, type TradeView } from "./trade-statement";

/** 엑셀은 양식처럼 한 시트에 100대까지(넘으면 다음 시트), 차가 적어도 10줄은 그린다 */
export const XLSX_ROWS = 100;
const XLSX_MIN_ROWS = 10;

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// 글꼴 0 보통 · 1 굵게 · 2 제목 / 채우기 2 머리줄 / 테두리 1 가는 선
// 셀 모양(s): 0 기본 · 1 제목 · 2 이름표 굵게 · 3 값(밑줄) · 4 머리줄 · 5 가운데 · 6 왼쪽 줄바꿈 · 7 금액 · 8 합계 글 · 9 합계 금액 · 10 총액 글
const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0"/></numFmts><fonts count="3"><font><sz val="10"/><name val="맑은 고딕"/></font><font><b/><sz val="10"/><name val="맑은 고딕"/></font><font><b/><sz val="22"/><name val="맑은 고딕"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFEEF1F5"/></patternFill></fill></fills><borders count="3"><border/><border><left style="thin"/><right style="thin"/><top style="thin"/><bottom style="thin"/></border><border><bottom style="thin"/></border></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="11"><xf/><xf fontId="2" borderId="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf><xf fontId="1" applyFont="1" applyAlignment="1"><alignment vertical="center"/></xf><xf borderId="2" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf><xf fontId="1" fillId="2" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf><xf borderId="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf><xf borderId="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="164" borderId="1" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf><xf fontId="1" fillId="2" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf><xf numFmtId="164" fontId="1" fillId="2" borderId="1" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf><xf fontId="1" borderId="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf></cellXfs></styleSheet>`;

// 테크베이 새 양식(2026-12) 열 너비: A 여백 ~ R 항목별 합계. E(차량번호)는 양식에 없어 넉넉히
const WIDTHS = [1.25, 5, 14.38, 11.38, 11, 12, 11.38, 11.13, 12.38, 17.38, 9.75, 8.63, 12.75, 12.38, 16, 20.38, 11, 19.25];
const COLS = "ABCDEFGHIJKLMNOPQR";
/** 항목별 금액 칸(K~Q)과 그 합계(R) */
const AMT_COLS = "KLMNOPQ";

type Cell = { v?: string | number; f?: string; s: number };

function sheetXml(view: TradeView, rows: TradeRow[], page: number, pages: number): string {
  const grid = new Map<number, Map<string, Cell>>();
  const heights = new Map<number, number>();
  const put = (r: number, c: string, cell: Cell) => {
    if (!grid.has(r)) grid.set(r, new Map());
    grid.get(r)!.set(c, cell);
  };
  const box = (r: number, from: string, to: string, s: number) => {
    for (const c of COLS.slice(COLS.indexOf(from), COLS.indexOf(to) + 1)) if (!grid.get(r)?.has(c)) put(r, c, { s });
  };
  const merges: string[] = [];

  heights.set(1, 8);
  heights.set(2, 40);
  put(2, "B", { v: "거 래 명 세 서", s: 1 });
  box(2, "B", "J", 1);
  merges.push("B2:J2");
  const heads: [number, string, string][] = [
    [4, "업체명", view.head.from],
    [5, "청구일자", view.head.date],
    [6, "수신", view.head.to],
  ];
  for (const [r, k, v] of heads) {
    heights.set(r, 21);
    put(r, "C", { v: k, s: 2 });
    put(r, "D", { v, s: 3 });
    box(r, "D", "E", 3);
    merges.push(`D${r}:E${r}`);
  }
  put(8, "C", { v: pages > 1 ? `아래와 같은 내역으로 청구합니다. (${page}/${pages}쪽)` : "아래와 같은 내역으로 청구합니다.", s: 0 });

  const n = Math.max(XLSX_MIN_ROWS, rows.length);
  const first = 13;
  const last = first + n - 1;
  const sum = last + 1;
  heights.set(11, 24);
  put(11, "B", { v: "  총 청구금액(VAT 포함)", s: 10 });
  box(11, "B", "E", 10);
  merges.push("B11:E11");
  const pageTotal = rows.reduce((s, r) => s + r.totalWon, 0);
  put(11, "F", { f: `H${sum}`, v: pageTotal, s: 9 });

  heights.set(12, 33);
  ["순번", "출고일자", "차종", "차량번호", "공급가액", "세액", "합계", "정비 및 수리 작업내용\n(자세히 기재)"].forEach((h, i) => put(12, COLS[i + 1], { v: h, s: 4 }));
  put(12, "J", { s: 4 });
  merges.push("I12:J12");
  TRADE_COLS.forEach((c, i) => put(12, AMT_COLS[i], { v: c.label, s: 4 }));
  put(12, "R", { v: "합계", s: 4 });
  const start = (page - 1) * XLSX_ROWS;
  for (let i = 0; i < n; i++) {
    const r = first + i;
    const x = rows[i];
    put(r, "B", { v: start + i + 1, s: 5 });
    merges.push(`I${r}:J${r}`);
    if (x) {
      put(r, "C", { v: x.deliveredOn.replaceAll("-", "."), s: 5 });
      put(r, "D", { v: x.carName, s: 6 });
      put(r, "E", { v: x.plateNo, s: 5 });
      put(r, "F", { v: x.supplyWon, s: 7 });
      put(r, "G", { v: x.vatWon, s: 7 });
      put(r, "H", { f: `F${r}+G${r}`, v: x.supplyWon + x.vatWon, s: 7 });
      put(r, "I", { v: x.work.join("\n"), s: 6 });
      put(r, "J", { s: 6 });
      TRADE_COLS.forEach((c, j) => put(r, AMT_COLS[j], x.amounts[c.key] ? { v: x.amounts[c.key], s: 7 } : { s: 7 }));
      put(r, "R", { f: `SUM(K${r}:Q${r})`, v: x.supplyWon, s: 7 });
      heights.set(r, Math.max(22, 15 * Math.max(1, x.work.length) + 4));
    } else {
      box(r, "C", "R", 5);
      heights.set(r, 22);
    }
  }
  const supply = rows.reduce((s, r) => s + r.supplyWon, 0);
  const vat = rows.reduce((s, r) => s + r.vatWon, 0);
  const amounts = sumAmounts(rows);
  heights.set(sum, 24);
  put(sum, "B", { v: "합계", s: 8 });
  box(sum, "B", "E", 8);
  merges.push(`B${sum}:E${sum}`);
  put(sum, "F", { f: `SUM(F${first}:F${last})`, v: supply, s: 9 });
  put(sum, "G", { f: `SUM(G${first}:G${last})`, v: vat, s: 9 });
  put(sum, "H", { f: `SUM(H${first}:H${last})`, v: supply + vat, s: 9 });
  put(sum, "I", { s: 8 });
  put(sum, "J", { s: 8 });
  merges.push(`I${sum}:J${sum}`);
  TRADE_COLS.forEach((c, j) => put(sum, AMT_COLS[j], { f: `SUM(${AMT_COLS[j]}${first}:${AMT_COLS[j]}${last})`, v: amounts[c.key], s: 9 }));
  put(sum, "R", { f: `SUM(R${first}:R${last})`, v: supply, s: 9 });
  if (pages > 1 && page === pages) {
    const all = sum + 1;
    heights.set(all, 24);
    put(all, "B", { v: `전체 ${pages}쪽 합계 (${view.rows.length}대)`, s: 8 });
    box(all, "B", "E", 8);
    merges.push(`B${all}:E${all}`);
    put(all, "F", { v: view.supply, s: 9 });
    put(all, "G", { v: view.vat, s: 9 });
    put(all, "H", { v: view.total, s: 9 });
    put(all, "I", { s: 8 });
    put(all, "J", { s: 8 });
    merges.push(`I${all}:J${all}`);
    TRADE_COLS.forEach((c, j) => put(all, AMT_COLS[j], { v: view.amounts[c.key], s: 9 }));
    put(all, "R", { v: view.supply, s: 9 });
  }

  const rowNos = [...new Set([...grid.keys(), ...heights.keys()])].sort((a, b) => a - b);
  const sheetData = rowNos
    .map((r) => {
      const cells = [...(grid.get(r) ?? new Map<string, Cell>()).entries()]
        .sort(([a], [b]) => COLS.indexOf(a) - COLS.indexOf(b))
        .map(([c, cell]) => {
          const ref = `${c}${r}`;
          const f = cell.f ? `<f>${esc(cell.f)}</f>` : "";
          if (typeof cell.v === "number") return `<c r="${ref}" s="${cell.s}">${f}<v>${cell.v}</v></c>`;
          if (cell.v != null && cell.v !== "") return `<c r="${ref}" s="${cell.s}" t="inlineStr"><is><t xml:space="preserve">${esc(cell.v)}</t></is></c>`;
          return `<c r="${ref}" s="${cell.s}"/>`;
        })
        .join("");
      const h = heights.get(r);
      return `<row r="${r}"${h ? ` ht="${h}" customHeight="1"` : ""}>${cells}</row>`;
    })
    .join("");
  const cols = `<cols>${WIDTHS.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols>`;
  const end = pages > 1 && page === pages ? sum + 1 : sum;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:R${end}"/><sheetViews><sheetView workbookViewId="0" showGridLines="0"/></sheetViews><sheetFormatPr defaultRowHeight="15"/>${cols}<sheetData>${sheetData}</sheetData><mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${m}"/>`).join("")}</mergeCells><printOptions horizontalCentered="1"/><pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0" footer="0"/><pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/></worksheet>`;
}

/** 거래명세서 엑셀 파일 */
export function tradeXlsx(view: TradeView): Buffer {
  const pages = tradePages(view.rows, XLSX_ROWS);
  const names = pages.map((_, i) => (pages.length > 1 ? `거래명세서 ${i + 1}쪽` : "거래명세서"));
  const files: [string, string][] = [
    [
      "[Content_Types].xml",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${pages
        .map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)
        .join("")}</Types>`,
    ],
    ["_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    [
      "xl/workbook.xml",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names
        .map((nm, i) => `<sheet name="${esc(nm)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
        .join("")}</sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`,
    ],
    [
      "xl/_rels/workbook.xml.rels",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${pages
        .map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`)
        .join("")}<Relationship Id="rId${pages.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    ],
    ["xl/styles.xml", STYLES],
    ...pages.map((rows, i): [string, string] => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(view, rows, i + 1, pages.length)]),
  ];
  return zip(files.map(([n, t]) => [n, Buffer.from(t, "utf8")]));
}

/** 내려받는 파일 이름: 거래명세서_업체_청구일자.xlsx */
export const tradeFileName = (view: TradeView) => `거래명세서_${view.customer.name}_${view.head.date.replaceAll(".", "")}.xlsx`.replace(/[\\/:*?"<>|]/g, "_");
