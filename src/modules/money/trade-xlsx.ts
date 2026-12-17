// 거래명세서 엑셀: 테크베이 새 양식(2026-12 '헤이딜러_거래명세서 양식 도색')과 같은 칸 순서로, 인쇄 화면과 같은 모양(회색 머리줄·가는 선)으로 만든다(A4 가로, 폭 한 장 맞춤, 머리줄 틀 고정·쪽마다 반복).
// B~J 기본 칸(작업내용 I:J 합침) + K~Q 항목별 금액(도색·판금·복원·범퍼 오버홀·탈부착·부분도색·부품(또는 기타)) + R 항목 합계(=공급가액).
// 100대가 넘으면 '2쪽' 시트로 잇고, 총 청구금액·합계는 쪽마다 그 쪽 합, 마지막 쪽 아래 전체 합계를 한 줄 더 둔다.
import { zip } from "@/modules/platform/xlsx-write";
import { sumAmounts, TRADE_COLS, tradePages, type TradeRow, type TradeView } from "./trade-statement";

/** 엑셀은 양식처럼 한 시트에 100대까지(넘으면 다음 시트), 차가 적어도 10줄은 그린다 */
export const XLSX_ROWS = 100;
const XLSX_MIN_ROWS = 10;

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// 글꼴 0 보통(10) · 1 굵게 · 2 제목(20 굵게) · 3 작은 글(9) · 4 총액(13 굵게) · 5 작은 회색(8)
// 채우기 2 머리줄(옅은 회색) · 3 합계줄(더 옅은 회색) / 테두리 1 가는 선 · 2 바깥 굵은 선 없이 아래 굵은 선
// 숫자 164 #,##0 · 165 0이면 비움 · 166 ₩ #,##0
// 셀 모양(s): 0 기본 · 1 제목 · 2 이름표(머리 칸) · 3 값(테두리 왼쪽) · 4 머리줄 · 5 가운데 · 6 왼쪽 줄바꿈(작은 글) · 7 금액
//            8 합계 글 · 9 합계 금액 · 10 총액 이름표 · 11 총액 값 · 12 항목 금액(0이면 비움) · 13 합계줄 항목 금액(0이면 비움) · 14 안내(작은 회색)
const XF = [
  `<xf/>`,
  `<xf fontId="2" applyFont="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>`,
  `<xf fontId="1" fillId="2" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>`,
  `<xf borderId="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" indent="1"/></xf>`,
  `<xf fontId="1" fillId="2" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>`,
  `<xf fontId="3" borderId="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>`,
  `<xf fontId="3" borderId="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>`,
  `<xf numFmtId="164" fontId="3" borderId="1" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>`,
  `<xf fontId="1" fillId="3" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>`,
  `<xf numFmtId="164" fontId="1" fillId="3" borderId="1" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>`,
  `<xf fontId="1" fillId="2" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>`,
  `<xf numFmtId="166" fontId="4" borderId="1" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center" indent="1"/></xf>`,
  `<xf numFmtId="165" fontId="3" borderId="1" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>`,
  `<xf numFmtId="165" fontId="1" fillId="3" borderId="1" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>`,
  `<xf fontId="5" applyFont="1" applyAlignment="1"><alignment vertical="center"/></xf>`,
];
const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="3"><numFmt numFmtId="164" formatCode="#,##0"/><numFmt numFmtId="165" formatCode="#,##0;-#,##0;;@"/><numFmt numFmtId="166" formatCode="&quot;₩ &quot;#,##0"/></numFmts><fonts count="6"><font><sz val="10"/><name val="맑은 고딕"/></font><font><b/><sz val="10"/><name val="맑은 고딕"/></font><font><b/><sz val="20"/><name val="맑은 고딕"/></font><font><sz val="9"/><name val="맑은 고딕"/></font><font><b/><sz val="13"/><name val="맑은 고딕"/></font><font><sz val="8"/><color rgb="FF555555"/><name val="맑은 고딕"/></font></fonts><fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE9EDF2"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF4F6F8"/></patternFill></fill></fills><borders count="2"><border/><border><left style="thin"/><right style="thin"/><top style="thin"/><bottom style="thin"/></border></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="${XF.length}">${XF.join("")}</cellXfs></styleSheet>`;

// 테크베이 새 양식(2026-12) 열 너비: A 여백 ~ R 항목별 합계(작업내용 I:J 합침)
const WIDTHS = [1.25, 5, 11, 15, 11, 11.5, 10, 11.5, 14, 22, 10, 10, 10, 11, 10, 13, 11, 11.5];
const COLS = "ABCDEFGHIJKLMNOPQR";
/** 항목별 금액 칸(K~Q)과 그 합계(R) */
const AMT_COLS = "KLMNOPQ";
/** 머리줄(표 위 두 줄)과 첫 차 줄 */
const HEAD1 = 11;
const HEAD2 = 12;
const FIRST = 13;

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
  const merge = (r1: number, c1: string, r2: number, c2: string) => merges.push(`${c1}${r1}:${c2}${r2}`);

  heights.set(1, 8);
  heights.set(2, 42);
  put(2, "B", { v: "거 래 명 세 서", s: 1 });
  merge(2, "B", 2, "R");
  heights.set(3, 8);
  // 머리 칸: 업체명·청구일자·수신(왼쪽), 총 청구금액(오른쪽)
  const heads: [number, string, string][] = [
    [4, "업체명", view.head.from],
    [5, "청구일자", view.head.date],
    [6, "수신", view.head.to],
  ];
  for (const [r, k, v] of heads) {
    heights.set(r, 22);
    put(r, "B", { v: k, s: 2 });
    box(r, "C", "C", 2);
    merge(r, "B", r, "C");
    put(r, "D", { v, s: 3 });
    box(r, "E", "F", 3);
    merge(r, "D", r, "F");
  }
  const pageTotal = rows.reduce((s, r) => s + r.totalWon, 0);
  const n = Math.max(XLSX_MIN_ROWS, rows.length);
  const last = FIRST + n - 1;
  const sum = last + 1;
  put(5, "N", { v: "총 청구금액(VAT 포함)", s: 10 });
  box(5, "O", "O", 10);
  merge(5, "N", 6, "O");
  put(5, "P", { f: `H${sum}`, v: pageTotal, s: 11 });
  box(5, "Q", "R", 11);
  box(6, "N", "O", 10);
  box(6, "P", "R", 11);
  merge(5, "P", 6, "R");
  heights.set(7, 8);
  put(8, "B", { v: pages > 1 ? `아래와 같은 내역으로 청구합니다. (${page}/${pages}쪽)` : "아래와 같은 내역으로 청구합니다.", s: 0 });
  heights.set(8, 20);

  // 표 머리줄 두 줄: 기본 칸은 두 줄 합침, 항목별 금액은 위 줄에 묶음 이름
  heights.set(HEAD1, 20);
  heights.set(HEAD2, 44);
  ["순번", "출고일자", "차종", "차량번호", "공급가액", "세액", "합계", "정비 및 수리 작업내용\n(자세히 기재)"].forEach((h, i) => {
    const c = COLS[i + 1];
    put(HEAD1, c, { v: h, s: 4 });
    put(HEAD2, c, { s: 4 });
    if (c !== "I") merge(HEAD1, c, HEAD2, c);
  });
  box(HEAD1, "J", "J", 4);
  box(HEAD2, "J", "J", 4);
  merge(HEAD1, "I", HEAD2, "J");
  put(HEAD1, "K", { v: "항목별 금액(공급가액)", s: 4 });
  box(HEAD1, "L", "R", 4);
  merge(HEAD1, "K", HEAD1, "R");
  TRADE_COLS.forEach((c, i) => put(HEAD2, AMT_COLS[i], { v: c.label, s: 4 }));
  put(HEAD2, "R", { v: "합계", s: 4 });

  const start = (page - 1) * XLSX_ROWS;
  for (let i = 0; i < n; i++) {
    const r = FIRST + i;
    const x = rows[i];
    put(r, "B", { v: start + i + 1, s: 5 });
    merge(r, "I", r, "J");
    if (x) {
      put(r, "C", { v: x.deliveredOn.replaceAll("-", "."), s: 5 });
      put(r, "D", { v: x.carName, s: 6 });
      put(r, "E", { v: x.plateNo, s: 5 });
      put(r, "F", { v: x.supplyWon, s: 7 });
      put(r, "G", { v: x.vatWon, s: 7 });
      put(r, "H", { f: `F${r}+G${r}`, v: x.supplyWon + x.vatWon, s: 7 });
      put(r, "I", { v: x.work.join("\n"), s: 6 });
      put(r, "J", { s: 6 });
      TRADE_COLS.forEach((c, j) => put(r, AMT_COLS[j], x.amounts[c.key] ? { v: x.amounts[c.key], s: 12 } : { s: 12 }));
      put(r, "R", { f: `SUM(K${r}:Q${r})`, v: x.supplyWon, s: 7 });
      heights.set(r, Math.max(24, 13 * Math.max(1, x.work.length) + 8));
    } else {
      box(r, "C", "R", 5);
      heights.set(r, 24);
    }
  }
  const supply = rows.reduce((s, r) => s + r.supplyWon, 0);
  const vat = rows.reduce((s, r) => s + r.vatWon, 0);
  const amounts = sumAmounts(rows);
  const totalRow = (r: number, label: string, cells: { F: Cell; G: Cell; H: Cell; amt: (j: number) => Cell; R: Cell }) => {
    heights.set(r, 26);
    put(r, "B", { v: label, s: 8 });
    box(r, "C", "E", 8);
    merge(r, "B", r, "E");
    put(r, "F", cells.F);
    put(r, "G", cells.G);
    put(r, "H", cells.H);
    box(r, "I", "J", 8);
    merge(r, "I", r, "J");
    TRADE_COLS.forEach((_, j) => put(r, AMT_COLS[j], cells.amt(j)));
    put(r, "R", cells.R);
  };
  totalRow(sum, "합 계", {
    F: { f: `SUM(F${FIRST}:F${last})`, v: supply, s: 9 },
    G: { f: `SUM(G${FIRST}:G${last})`, v: vat, s: 9 },
    H: { f: `SUM(H${FIRST}:H${last})`, v: supply + vat, s: 9 },
    amt: (j) => ({ f: `SUM(${AMT_COLS[j]}${FIRST}:${AMT_COLS[j]}${last})`, v: amounts[TRADE_COLS[j].key], s: 13 }),
    R: { f: `SUM(R${FIRST}:R${last})`, v: supply, s: 9 },
  });
  let end = sum;
  if (pages > 1 && page === pages) {
    end = sum + 1;
    totalRow(end, `전체 ${pages}쪽 합계 (${view.rows.length}대)`, {
      F: { v: view.supply, s: 9 },
      G: { v: view.vat, s: 9 },
      H: { v: view.total, s: 9 },
      amt: (j) => ({ v: view.amounts[TRADE_COLS[j].key], s: 13 }),
      R: { v: view.supply, s: 9 },
    });
  }
  end += 1;
  put(end, "B", { v: "항목별 금액은 부가세를 뺀 공급가액이며, 항목별 합계는 공급가액과 같습니다.", s: 14 });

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
  // 표 머리줄 아래로 틀 고정(차가 많아도 머리줄이 보이게)
  const view0 = `<sheetViews><sheetView workbookViewId="0" showGridLines="0"><pane ySplit="${HEAD2}" topLeftCell="A${FIRST}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="B${FIRST}" sqref="B${FIRST}"/></sheetView></sheetViews>`;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:R${end}"/>${view0}<sheetFormatPr defaultRowHeight="15"/>${cols}<sheetData>${sheetData}</sheetData><mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${m}"/>`).join("")}</mergeCells><printOptions horizontalCentered="1"/><pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.2" footer="0.2"/><pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/><headerFooter><oddFooter>&amp;C&amp;P / &amp;N</oddFooter></headerFooter></worksheet>`;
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
        .join("")}</sheets><definedNames>${names
        .map((nm, i) => `<definedName name="_xlnm.Print_Titles" localSheetId="${i}">'${esc(nm)}'!$${HEAD1}:$${HEAD2}</definedName>`)
        .join("")}</definedNames><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`,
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
