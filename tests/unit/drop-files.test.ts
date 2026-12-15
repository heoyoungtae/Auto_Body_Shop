// 파일 끌어 놓기(대표 원칙 2026-12-15): 칸의 accept 에 맞는 파일만 넣는다
import { describe, expect, it } from "vitest";
import { accepts } from "@/app/_drop-files";

describe("끌어 놓은 파일 종류", () => {
  it("확장자·종류·와일드카드", () => {
    expect(accepts(".xlsx,.xls,.csv", { name: "진성.XLSX", type: "" })).toBe(true);
    expect(accepts(".xlsx,.csv", { name: "a.pdf", type: "application/pdf" })).toBe(false);
    expect(accepts("image/*,video/*", { name: "v.mp4", type: "video/mp4" })).toBe(true);
    expect(accepts("image/*", { name: "a.xlsx", type: "application/vnd.ms-excel" })).toBe(false);
    expect(accepts("application/pdf", { name: "a.pdf", type: "application/pdf" })).toBe(true);
    expect(accepts("", { name: "아무거나.bin", type: "" })).toBe(true);
  });
});
