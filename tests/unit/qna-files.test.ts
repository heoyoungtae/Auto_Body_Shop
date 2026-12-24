// 개발자 Q&A 첨부 형식 확인(대표 2026-12-24 "다른 파일도 받아라", "한글HWP도")
import { describe, expect, it } from "vitest";
import { qnaKindOfPath, sniffQnaFile } from "@/modules/staff/qna-files";
import { zip } from "@/modules/platform/xlsx-write";

const u8 = (...a: number[]) => Uint8Array.from(a);
const ok = (r: ReturnType<typeof sniffQnaFile>) => ("error" in r ? r.error : `${r.kind}:${r.ext}`);

describe("개발자 Q&A 첨부 형식", () => {
  it("사진·PDF·동영상", () => {
    expect(ok(sniffQnaFile(u8(0xff, 0xd8, 0xff, 0xe0, 1, 2), "a.jpg"))).toBe("image:jpg");
    expect(ok(sniffQnaFile(new TextEncoder().encode("%PDF-1.7 ..."), "a.pdf"))).toBe("pdf:pdf");
    expect(ok(sniffQnaFile(u8(0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x71, 0x74, 0x20, 0x20, 0), "a.mov"))).toBe("video:mov");
  });
  it("한글(hwp·hwpx)·엑셀·워드", () => {
    expect(ok(sniffQnaFile(u8(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0), "문서.hwp"))).toBe("hwp:hwp");
    const hwpx = new Uint8Array(zip([["mimetype", Buffer.from(new TextEncoder().encode("application/hwp+zip"))], ["Contents/section0.xml", Buffer.from(new TextEncoder().encode("<x/>"))]]));
    expect(ok(sniffQnaFile(hwpx, "문서.hwpx"))).toBe("hwp:hwpx");
    const xlsx = new Uint8Array(zip([["xl/workbook.xml", Buffer.from(new TextEncoder().encode("<x/>"))]]));
    expect(ok(sniffQnaFile(xlsx, "표.xlsx"))).toBe("sheet:xlsx");
    expect(ok(sniffQnaFile(new TextEncoder().encode("a,b\n1,2\n"), "표.csv"))).toBe("sheet:csv");
  });
  it("매크로·실행 파일·빈 파일은 받지 않는다", () => {
    const xlsm = new Uint8Array(zip([["xl/workbook.xml", Buffer.from(new TextEncoder().encode("<x/>"))], ["xl/vbaProject.bin", Buffer.from(u8(1))]]));
    expect(ok(sniffQnaFile(xlsm, "표.xlsx"))).toMatch(/매크로/);
    expect(ok(sniffQnaFile(u8(0x4d, 0x5a, 0x90, 0), "a.exe"))).toMatch(/받지 않습니다/);
    expect(ok(sniffQnaFile(new Uint8Array(0), "a.txt"))).toMatch(/빈 파일/);
  });
  it("경로로 종류", () => {
    expect(qnaKindOfPath("qa/x/1.hwpx")).toBe("hwp");
    expect(qnaKindOfPath("qa/x/1.webp")).toBe("image");
  });
});
