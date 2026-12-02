import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { cleanImage, cleanJpeg, cleanPng, cleanWebp, makeSafe, pdfRisk } from "@/modules/platform/file-safety";
import { readSheet, sheetFormat, sheetHasMacro, gridToCsv, SheetError } from "@/modules/bank/sheet-read";
import { showsInline, storedHeaders } from "@/modules/platform/storage";

const fx = (n: string) => new Uint8Array(readFileSync(join(__dirname, "../fixtures/upload", n)));
const has = (b: Uint8Array, s: string) => Buffer.from(b).includes(Buffer.from(s, "latin1"));

describe("사진 숨은 정보 지우기", () => {
  it("JPG: 기기·위치·설명·덧붙은 글은 지우고 돌림 방향은 남긴다", () => {
    const src = fx("gps.jpg");
    expect(has(src, "SecretPhone")).toBe(true);
    const r = cleanJpeg(src);
    expect(r.width).toBe(64);
    expect(r.height).toBe(48);
    expect(has(r.bytes, "SecretPhone")).toBe(false);
    expect(has(r.bytes, "hidden comment")).toBe(false);
    expect(has(r.bytes, "<script>")).toBe(false);
    expect([...r.bytes.subarray(-2)]).toEqual([0xff, 0xd9]);
    // 돌림 방향 6 만 담은 EXIF
    expect(has(r.bytes, "Exif\0\0MM")).toBe(true);
    expect(Buffer.from(r.bytes).includes(Buffer.from([0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6]))).toBe(true);
  });

  it("JPG: 점진식(progressive)도 그림 데이터를 그대로 옮긴다", () => {
    const src = fx("gps-progressive.jpg");
    const r = cleanJpeg(src);
    expect(has(r.bytes, "SecretPhone")).toBe(false);
    expect([...r.bytes.subarray(-2)]).toEqual([0xff, 0xd9]);
    // SOS 개수가 같아야 한다(여러 번 나눠 그리는 그림)
    const sos = (b: Uint8Array) => b.reduce((n, x, i) => n + (x === 0xff && b[i + 1] === 0xda ? 1 : 0), 0);
    expect(sos(r.bytes)).toBe(sos(src));
    expect(sos(src)).toBeGreaterThan(1);
  });

  it("PNG: 글 덩어리·EXIF·끝 뒤 데이터 지움", () => {
    const src = fx("meta.png");
    const r = cleanPng(src);
    expect(r.width).toBe(64);
    expect(has(r.bytes, "secret text")).toBe(false);
    expect(has(r.bytes, "SecretPhone")).toBe(false);
    expect(has(r.bytes, "TRAILINGJUNK")).toBe(false);
    expect(has(r.bytes.subarray(-8), "IEND")).toBe(true);
  });

  it("WEBP: EXIF 덩어리 지우고 표시 끔, 크기 바로잡음", () => {
    const src = fx("meta.webp");
    expect(has(src, "SecretPhone")).toBe(true);
    const r = cleanWebp(src);
    expect(r.width).toBe(64);
    expect(r.height).toBe(48);
    expect(has(r.bytes, "SecretPhone")).toBe(false);
    expect(Buffer.from(r.bytes).readUInt32LE(4)).toBe(r.bytes.length - 8);
    const plain = cleanWebp(fx("plain.webp"));
    expect(plain.width).toBe(64);
  });

  it("깨진 사진·너무 큰 해상도는 받지 않는다", () => {
    expect(() => cleanImage(fx("gps.jpg").subarray(0, 200), "jpg")).toThrow(/깨졌/);
    const png = fx("meta.png").slice();
    // IHDR 너비를 20000×... 로 바꾼다(CRC 는 보지 않음)
    Buffer.from(png.buffer).writeUInt32BE(20000, 16);
    Buffer.from(png.buffer).writeUInt32BE(20000, 20);
    expect(() => cleanImage(png, "png")).toThrow(/너무 큽니다/);
  });
});

describe("PDF 위험 요소", () => {
  it("평범한 PDF(열 때 쪽 맞춤)는 통과", () => {
    expect(pdfRisk(fx("clean.pdf"))).toBeNull();
    expect(makeSafe(fx("clean.pdf"), "pdf")).toEqual(fx("clean.pdf"));
  });
  it("자바스크립트·숨긴 이름·압축 속·프로그램 실행·첨부 파일을 찾는다", () => {
    expect(pdfRisk(fx("js.pdf"))).toBe("자바스크립트");
    expect(pdfRisk(fx("js-hex.pdf"))).toBe("자바스크립트");
    expect(pdfRisk(fx("js-compressed.pdf"))).toBe("자바스크립트");
    expect(pdfRisk(fx("launch.pdf"))).toBe("프로그램 실행");
    expect(pdfRisk(fx("embedded.pdf"))).toBe("첨부 파일");
    expect(() => makeSafe(fx("js.pdf"), "pdf")).toThrow(/인쇄 › PDF로 저장/);
  });
});

describe("엑셀 압축 폭탄·매크로", () => {
  it("풀면 100MB 넘는 엑셀은 메모리를 쓰기 전에 거절", () => {
    expect(() => readSheet(fx("bomb.xlsx"), "bomb.xlsx")).toThrow(SheetError);
    expect(() => readSheet(fx("bomb.xlsx"), "bomb.xlsx")).toThrow(/너무 커지는/);
  });
  it("매크로 엑셀을 알아본다(xlsx·xls)", () => {
    expect(sheetHasMacro(fx("macro.xlsm"))).toBe(true);
    expect(sheetHasMacro(new Uint8Array(readFileSync(join(__dirname, "../fixtures/bank/kb-bank.xlsx"))))).toBe(false);
    expect(sheetHasMacro(new Uint8Array(readFileSync(join(__dirname, "../fixtures/bank/hana-bank.xls"))))).toBe(false);
  });
  it("형식은 내용으로 본다", () => {
    expect(sheetFormat(new Uint8Array(readFileSync(join(__dirname, "../fixtures/bank/kb-bank.xlsx"))))).toBe("xlsx");
    expect(sheetFormat(new TextEncoder().encode("품명,수량\n볼트,3"))).toBe("csv");
    expect(sheetFormat(new TextEncoder().encode("<html><table><tr><td>1</td></tr></table>"))).toBe("html");
    expect(sheetFormat(fx("gps.jpg"))).toBeNull();
    expect(sheetFormat(fx("clean.pdf"))).toBeNull();
  });
  it("CSV 로 바꿀 때 수식으로 돌 칸은 글로 막는다", () => {
    expect(gridToCsv([["=cmd|' /C calc'!A0", -3, "a,b"]])).toBe("﻿'=cmd|' /C calc'!A0,-3,\"a,b\"");
  });
});

describe("보관 파일 응답", () => {
  it("엑셀·CSV 는 내려받기로만", () => {
    expect(showsInline("quotes/QT-1/a.xlsx")).toBe(false);
    expect(storedHeaders("quotes/QT-1/a.csv", "private")["content-disposition"]).toMatch(/^attachment/);
    expect(storedHeaders("ro/RO-1/a.jpg", "private")["content-disposition"]).toBeUndefined();
  });
});
