// 올린 파일을 보관하기 전에 해 없게 정리·검사한다(대표 2026-12-02 '파일 올리기 보안 강화' 1묶음).
// 1) 사진(JPG·PNG·WEBP): 촬영 위치(GPS)·기기·메모 같은 숨은 정보와, 그림 끝 뒤에 몰래 덧붙인 데이터를 지운다.
//    그림 자체(화소)는 건드리지 않아 화질은 그대로다. 휴대폰 사진의 '돌림 방향' 하나만 남겨 옆으로 눕지 않게 한다.
//    너무 큰 해상도(5천만 화소 넘음)는 화면을 멈추게 할 수 있어 받지 않는다.
// 2) PDF: 안에 든 자바스크립트·프로그램 실행·첨부 파일·멀티미디어를 찾으면 받지 않는다(압축된 부분도 풀어 본다).
// 외부 라이브러리 없이 파일 구조만 읽는다.
import { inflateSync } from "node:zlib";
import { UserError } from "./errors";
import { josa } from "@/modules/platform/josa";

export const MAX_PIXELS = 50_000_000;

export class FileSafetyError extends UserError {}

const BROKEN = "사진 파일이 깨졌거나 읽을 수 없는 형식입니다. 휴대폰·PC에서 다시 저장해 올려 주세요";

// ── JPEG ──
/** EXIF 안의 돌림 방향(1~8). 없으면 null */
function exifOrientation(seg: Uint8Array): number | null {
  // seg: "Exif\0\0" + TIFF
  if (seg.length < 14 || String.fromCharCode(...seg.subarray(0, 4)) !== "Exif") return null;
  const t = seg.subarray(6);
  const le = t[0] === 0x49 && t[1] === 0x49;
  if (!le && !(t[0] === 0x4d && t[1] === 0x4d)) return null;
  const v = new DataView(t.buffer, t.byteOffset, t.byteLength);
  const u16 = (o: number) => v.getUint16(o, le);
  const u32 = (o: number) => v.getUint32(o, le);
  try {
    const ifd = u32(4);
    const n = u16(ifd);
    for (let i = 0; i < n; i++) {
      const e = ifd + 2 + i * 12;
      if (u16(e) === 0x0112) {
        const o = u16(e + 8);
        return o >= 1 && o <= 8 ? o : null;
      }
    }
  } catch {
    return null;
  }
  return null;
}

/** 돌림 방향만 담은 가장 작은 EXIF(APP1) */
function orientationApp1(o: number): Uint8Array {
  const body = [
    0x45, 0x78, 0x69, 0x66, 0, 0, // Exif\0\0
    0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, // MM, 42, IFD0 at 8
    0, 1, // 항목 1개
    0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, o, 0, 0, // Orientation SHORT 1 = o
    0, 0, 0, 0, // 다음 IFD 없음
  ];
  const len = body.length + 2;
  return Uint8Array.from([0xff, 0xe1, len >> 8, len & 0xff, ...body]);
}

const SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);

export function cleanJpeg(b: Uint8Array): { bytes: Uint8Array; width: number; height: number } {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) throw new FileSafetyError(BROKEN);
  const parts: Uint8Array[] = [b.subarray(0, 2)];
  let orientation: number | null = null;
  let width = 0;
  let height = 0;
  let p = 2;
  let wroteOrientation = false;
  const putOrientation = () => {
    if (!wroteOrientation && orientation && orientation !== 1) parts.push(orientationApp1(orientation));
    wroteOrientation = true;
  };
  for (;;) {
    if (p + 2 > b.length || b[p] !== 0xff) throw new FileSafetyError(BROKEN);
    const m = b[p + 1];
    if (m === 0xff) {
      p++;
      continue;
    }
    if (m === 0xd9) {
      parts.push(b.subarray(p, p + 2));
      break;
    }
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd7)) {
      parts.push(b.subarray(p, p + 2));
      p += 2;
      continue;
    }
    if (p + 4 > b.length) throw new FileSafetyError(BROKEN);
    const len = (b[p + 2] << 8) | b[p + 3];
    if (len < 2 || p + 2 + len > b.length) throw new FileSafetyError(BROKEN);
    const seg = b.subarray(p, p + 2 + len);
    const data = b.subarray(p + 4, p + 2 + len);
    // APP0(JFIF)·APP2 색 정보(ICC)·APP14(Adobe 색 변환)는 그림을 바르게 보이는 데 필요해 남긴다. 나머지 APP(EXIF·XMP 등)·설명(COM)은 지운다
    const isApp = m >= 0xe0 && m <= 0xef;
    if (m === 0xe1) orientation ??= exifOrientation(data);
    const icc = m === 0xe2 && String.fromCharCode(...data.subarray(0, 11)) === "ICC_PROFILE";
    const keep = (!isApp && m !== 0xfe) || m === 0xe0 || m === 0xee || icc;
    if (SOF.has(m) && len >= 7) {
      height = (data[1] << 8) | data[2];
      width = (data[3] << 8) | data[4];
    }
    if (!isApp && m !== 0xfe) putOrientation(); // 머리 정보가 끝나는 곳에 돌림 방향을 넣는다
    if (keep) parts.push(seg);
    p += 2 + len;
    if (m === 0xda) {
      // 압축된 그림 데이터: 다음 표시(FF 뒤 00·RST·FF 아닌 것)까지 그대로 옮긴다
      const start = p;
      while (p + 1 < b.length && !(b[p] === 0xff && b[p + 1] !== 0x00 && b[p + 1] !== 0xff && !(b[p + 1] >= 0xd0 && b[p + 1] <= 0xd7))) p++;
      if (p + 1 >= b.length) throw new FileSafetyError(BROKEN);
      parts.push(b.subarray(start, p));
    }
  }
  if (!width || !height) throw new FileSafetyError(BROKEN);
  return { bytes: concat(parts), width, height };
}

// ── PNG ──
// 그림을 그리는 데 필요한 덩어리만 남긴다(글·EXIF·시간 등은 지움). 움직이는 PNG(APNG) 덩어리도 남긴다
const PNG_KEEP = new Set(["IHDR", "PLTE", "IDAT", "IEND", "tRNS", "gAMA", "cHRM", "sRGB", "iCCP", "sBIT", "pHYs", "acTL", "fcTL", "fdAT"]);

export function cleanPng(b: Uint8Array): { bytes: Uint8Array; width: number; height: number } {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (b.length < 33 || sig.some((x, i) => b[i] !== x)) throw new FileSafetyError(BROKEN);
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const parts: Uint8Array[] = [b.subarray(0, 8)];
  let p = 8;
  let width = 0;
  let height = 0;
  for (;;) {
    if (p + 12 > b.length) throw new FileSafetyError(BROKEN);
    const len = v.getUint32(p);
    const type = String.fromCharCode(b[p + 4], b[p + 5], b[p + 6], b[p + 7]);
    const end = p + 12 + len;
    if (end > b.length) throw new FileSafetyError(BROKEN);
    if (type === "IHDR") {
      width = v.getUint32(p + 8);
      height = v.getUint32(p + 12);
    }
    if (PNG_KEEP.has(type)) parts.push(b.subarray(p, end));
    p = end;
    if (type === "IEND") break;
  }
  if (!width || !height) throw new FileSafetyError(BROKEN);
  return { bytes: concat(parts), width, height };
}

// ── WEBP ──
export function cleanWebp(b: Uint8Array): { bytes: Uint8Array; width: number; height: number } {
  const tag = (o: number) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
  if (b.length < 20 || tag(0) !== "RIFF" || tag(8) !== "WEBP") throw new FileSafetyError(BROKEN);
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const riffEnd = Math.min(b.length, 8 + v.getUint32(4, true));
  const chunks: Uint8Array[] = [];
  let width = 0;
  let height = 0;
  let p = 12;
  while (p + 8 <= riffEnd) {
    const type = tag(p);
    const len = v.getUint32(p + 4, true);
    const end = p + 8 + len + (len & 1);
    if (p + 8 + len > b.length) throw new FileSafetyError(BROKEN);
    const d = p + 8;
    if (type === "VP8X" && len >= 10) {
      width = 1 + (b[d + 4] | (b[d + 5] << 8) | (b[d + 6] << 16));
      height = 1 + (b[d + 7] | (b[d + 8] << 8) | (b[d + 9] << 16));
      const c = b.slice(p, Math.min(end, b.length));
      c[8] &= ~(0x08 | 0x04); // EXIF·XMP 있음 표시 끄기
      chunks.push(c);
    } else if (type === "VP8 " && len >= 10) {
      if (!width) {
        width = (b[d + 6] | (b[d + 7] << 8)) & 0x3fff;
        height = (b[d + 8] | (b[d + 9] << 8)) & 0x3fff;
      }
      chunks.push(b.subarray(p, Math.min(end, b.length)));
    } else if (type === "VP8L" && len >= 5) {
      if (!width) {
        const bits = b[d + 1] | (b[d + 2] << 8) | (b[d + 3] << 16) | (b[d + 4] << 24);
        width = (bits & 0x3fff) + 1;
        height = ((bits >>> 14) & 0x3fff) + 1;
      }
      chunks.push(b.subarray(p, Math.min(end, b.length)));
    } else if (type !== "EXIF" && type !== "XMP ") {
      chunks.push(b.subarray(p, Math.min(end, b.length)));
    }
    p = end;
  }
  if (!width || !height) throw new FileSafetyError(BROKEN);
  const body = concat(chunks);
  const head = new Uint8Array(12);
  head.set([0x52, 0x49, 0x46, 0x46]);
  new DataView(head.buffer).setUint32(4, body.length + 4, true);
  head.set([0x57, 0x45, 0x42, 0x50], 8);
  return { bytes: concat([head, body]), width, height };
}

/** 사진을 정리한다. 형식은 storage.sniffImage 로 이미 확인한 것 */
export function cleanImage(b: Uint8Array, ext: "jpg" | "png" | "webp"): Uint8Array {
  const r = ext === "jpg" ? cleanJpeg(b) : ext === "png" ? cleanPng(b) : cleanWebp(b);
  if (r.width * r.height > MAX_PIXELS)
    throw new FileSafetyError(`그림이 너무 큽니다(${r.width}×${r.height}). 긴 변 8000px 이하로 줄여 올려 주세요`);
  return r.bytes;
}

// ── PDF ──
// 이름 안의 #xx(16진수)로 숨긴 것도 풀어서 본다(/J#61vaScript = /JavaScript)
const RISKY = /\/(JavaScript|JS|Launch|EmbeddedFiles?|RichMedia)(?=[\s/<>[\]()%{}]|$)/;
const PDF_INFLATE_TOTAL = 50 * 1024 * 1024;

const RISK_LABEL: Record<string, string> = {
  JavaScript: "자바스크립트",
  JS: "자바스크립트",
  Launch: "프로그램 실행",
  EmbeddedFile: "첨부 파일",
  EmbeddedFiles: "첨부 파일",
  RichMedia: "멀티미디어(플래시 등)",
};

function riskIn(text: string): string | null {
  const m = RISKY.exec(text.replace(/#([0-9A-Fa-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))));
  return m ? RISK_LABEL[m[1]] : null;
}

/** PDF 안 위험 요소의 이름(없으면 null). 압축된 덩어리(FlateDecode)도 풀어 본다 */
export function pdfRisk(b: Uint8Array): string | null {
  const s = Buffer.from(b.buffer, b.byteOffset, b.byteLength).toString("latin1");
  const plain = riskIn(s);
  if (plain) return plain;
  let total = 0;
  const re = /stream\r?\n/g;
  for (let m = re.exec(s); m; m = re.exec(s)) {
    const start = m.index + m[0].length;
    const end = s.indexOf("endstream", start);
    if (end < 0) break;
    re.lastIndex = end;
    if (total >= PDF_INFLATE_TOTAL) break;
    let out: Buffer;
    try {
      out = inflateSync(b.subarray(start, end), { maxOutputLength: Math.min(10 * 1024 * 1024, PDF_INFLATE_TOTAL - total), finishFlush: 2 /* Z_SYNC_FLUSH: 끝이 조금 어긋나도 푼 데까지 */ });
    } catch {
      continue; // 압축이 아니거나(그림 등) 너무 큼 — 넘어감
    }
    total += out.length;
    const r = riskIn(out.toString("latin1"));
    if (r) return r;
  }
  return null;
}

export function checkPdf(b: Uint8Array) {
  const r = pdfRisk(b);
  if (r)
    throw new FileSafetyError(
      `이 PDF 안에 ${r}${josa(r, "이")} 들어 있어 받지 않습니다. PDF를 열어 '인쇄 › PDF로 저장'으로 새로 만들어 올려 주세요`,
    );
}

/** 보관 직전 정리·검사. 사진은 정리한 바이트를, PDF 는 검사만 하고 그대로 돌려준다 */
export function makeSafe(bytes: Uint8Array, ext: string): Uint8Array {
  if (ext === "jpg" || ext === "png" || ext === "webp") return cleanImage(bytes, ext);
  if (ext === "pdf") checkPdf(bytes);
  return bytes;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, x) => n + x.length, 0));
  let o = 0;
  for (const x of parts) {
    out.set(x, o);
    o += x.length;
  }
  return out;
}
