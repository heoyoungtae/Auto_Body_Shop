// PDF 안의 글자를 자리(x·y)와 함께 읽는다(대표 2027-01-02 "청구서 파일 올려 대조", 태양상사 청구서 PDF).
// 글자가 든 PDF만 읽는다(스캔·사진 PDF는 글자가 없어 빈 결과). 서버 안에서만 읽고 밖으로 보내지 않는다(pdfjs-dist, 무료).
import path from "node:path";

/** s: 앞 빈칸만 뺀 글자(뒤 빈칸은 둠: 꺾인 낱말 잇기에서 낱말 끝인지 보려고) */
export type PdfRow = { page: number; y: number; items: { x: number; s: string }[] };

const dir = () => path.join(process.cwd(), "node_modules", "pdfjs-dist");

/** 쪽마다 같은 높이(±2)의 글자를 한 줄로 묶어 위에서 아래, 왼쪽에서 오른쪽 차례로 */
export async function pdfRows(bytes: Uint8Array, maxPages = 30): Promise<PdfRow[]> {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await getDocument({
    data: new Uint8Array(bytes),
    cMapUrl: `${dir()}/cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${dir()}/standard_fonts/`,
    disableFontFace: true,
    isEvalSupported: false,
    useSystemFonts: false,
    verbosity: 0,
  }).promise;
  const out: PdfRow[] = [];
  try {
    for (let n = 1; n <= Math.min(doc.numPages, maxPages); n++) {
      const page = await doc.getPage(n);
      const tc = await page.getTextContent();
      const rows: PdfRow[] = [];
      for (const it of tc.items) {
        if (!("str" in it) || !it.str.trim()) continue;
        const y = it.transform[5];
        const x = it.transform[4];
        let r = rows.find((v) => Math.abs(v.y - y) <= 2);
        if (!r) rows.push((r = { page: n, y, items: [] }));
        r.items.push({ x, s: it.str.replace(/^\s+/, "") });
      }
      rows.sort((a, b) => b.y - a.y);
      for (const r of rows) r.items.sort((a, b) => a.x - b.x);
      out.push(...rows);
    }
  } finally {
    await doc.destroy();
  }
  return out;
}
