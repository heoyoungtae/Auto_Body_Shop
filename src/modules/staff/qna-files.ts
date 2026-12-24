// 개발자 Q&A 첨부(대표 2026-12-24 "다른 파일도 받아라", "한글HWP도"): 사진·PDF·동영상·엑셀·한글·워드·글 파일.
// 형식은 파일 앞머리(실제 내용)로 확인하고, 이름의 확장자는 같은 묶음 안에서 고를 때만 쓴다(xlsx·docx·hwpx 는 모두 zip).
// 매크로가 든 엑셀·워드는 받지 않는다. 저장 때 사진 숨은 정보 지우기·PDF 검사·백신 검사는 storeFile 이 한다.
import { Buffer } from "node:buffer";
import { sheetHasMacro, zipNames } from "@/modules/bank/sheet-read";
import { sniffImage, IMAGE_TYPES } from "@/modules/platform/storage";

export const QNA_FILE_MAX = 6;
/** 파일 하나 크기 한도(묻기 한 번에 보내는 전체는 앱 한도 30MB 안) */
export const QNA_FILE_BYTES = 20 * 1024 * 1024;
/** 파일 고르기 칸이 받는 것 */
export const QNA_ACCEPT = "image/*,video/mp4,video/quicktime,.mp4,.mov,.pdf,.xlsx,.xls,.csv,.docx,.hwp,.hwpx,.txt";
export const QNA_KINDS_TEXT = "사진·PDF·동영상(mp4·mov)·엑셀(xlsx·xls·csv)·한글(hwp·hwpx)·워드(docx)·글(txt)";

export type QnaFileKind = "image" | "pdf" | "video" | "sheet" | "hwp" | "doc" | "text";
export const QNA_KIND_LABEL: Record<QnaFileKind, string> = { image: "사진", pdf: "PDF", video: "동영상", sheet: "엑셀", hwp: "한글", doc: "워드", text: "글" };

const extOfName = (name: string) => (/\.([a-z0-9]{1,5})$/i.exec(name)?.[1] ?? "").toLowerCase();
const OLE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

/** 받을 수 있는 파일이면 저장할 확장자와 종류, 아니면 까닭(error) */
export function sniffQnaFile(bytes: Uint8Array, name: string): { ext: string; kind: QnaFileKind } | { error: string } {
  if (!bytes.length) return { error: "빈 파일입니다" };
  if (bytes.length > QNA_FILE_BYTES) return { error: `파일 하나는 ${QNA_FILE_BYTES / 1024 / 1024}MB까지입니다` };
  const ext = extOfName(name);
  const img = sniffImage(bytes);
  if (img) return { ext: IMAGE_TYPES[img], kind: "image" };
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (b.subarray(0, 5).toString("latin1") === "%PDF-") return { ext: "pdf", kind: "pdf" };
  if (b.length > 12 && b.subarray(4, 8).toString("latin1") === "ftyp") return { ext: ext === "mov" ? "mov" : "mp4", kind: "video" };
  if (b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04) {
    const names = zipNames(b);
    if (names.some((n) => /vbaProject\.bin$|(^|\/)macrosheets\//i.test(n))) return { error: "매크로가 든 파일은 받지 않습니다. 매크로 없는 형식(xlsx·docx)으로 저장해 올려 주세요" };
    if (ext === "xlsx" || names.some((n) => n.startsWith("xl/"))) return { ext: "xlsx", kind: "sheet" };
    if (ext === "docx" || names.some((n) => n.startsWith("word/"))) return { ext: "docx", kind: "doc" };
    if (ext === "hwpx" || names.some((n) => /^Contents\//.test(n))) return { ext: "hwpx", kind: "hwp" };
    return { error: `압축 파일은 받지 않습니다(${QNA_KINDS_TEXT})` };
  }
  if (OLE.every((v, i) => b[i] === v)) {
    if (ext === "hwp") return { ext: "hwp", kind: "hwp" };
    if (ext === "xls") return sheetHasMacro(bytes) ? { error: "매크로가 든 엑셀은 받지 않습니다. xlsx 로 저장해 올려 주세요" } : { ext: "xls", kind: "sheet" };
    return { error: `이 형식은 받지 않습니다(${QNA_KINDS_TEXT})` };
  }
  // 글 파일(csv·txt): 앞부분에 제어 문자(탭·줄바꿈 빼고)가 없어야 한다
  const ctrl = [...b.subarray(0, 4000)].filter((c) => c < 9 || (c > 13 && c < 32)).length;
  if (!ctrl && (ext === "csv" || ext === "txt")) return { ext, kind: ext === "csv" ? "sheet" : "text" };
  return { error: `이 형식은 받지 않습니다(${QNA_KINDS_TEXT})` };
}

/** 보관 경로로 본 종류(화면에 사진은 그림으로, 나머지는 파일 이름으로) */
export function qnaKindOfPath(path: string): QnaFileKind {
  const e = extOfName(path);
  if (e === "jpg" || e === "png" || e === "webp") return "image";
  if (e === "pdf") return "pdf";
  if (e === "mp4" || e === "mov") return "video";
  if (e === "xlsx" || e === "xls" || e === "csv") return "sheet";
  if (e === "hwp" || e === "hwpx") return "hwp";
  if (e === "docx") return "doc";
  return "text";
}
