// 결과보고서 창: 요구 항목 결과 글 → 세 칸(부품대기·작업불가·작업완료)·미입력(대표 2026-12-10)
import { describe, expect, it } from "vitest";
import { RESULT_KINDS, rowCols } from "@/app/portal-orders/report-dialog";
import { reportTodo, resultKind } from "@/modules/partner/report-todo";

describe("resultKind", () => {
  it("세 칸 차례는 부품대기·작업불가·작업완료", () => {
    expect(RESULT_KINDS.map((k) => k.label)).toEqual(["부품대기", "작업불가", "작업완료"]);
  });
  it("결과 글을 칸으로 가른다", () => {
    expect(resultKind("부품대기")).toBe("pending");
    expect(resultKind("작업불가")).toBe("fail");
    expect(resultKind("작업완료")).toBe("done");
    expect(resultKind("")).toBe("none");
    expect(resultKind("  ")).toBe("none");
    expect(resultKind("보류")).toBe("other");
  });
});

describe("rowCols", () => {
  it("줄 폭에 들어가는 칸 수", () => {
    expect(rowCols(88)).toBe(1);
    expect(rowCols(50)).toBe(1);
    expect(rowCols(88 * 4 + 6 * 3)).toBe(4);
    expect(rowCols(1100)).toBe(11);
  });
});

describe("reportTodo", () => {
  it("상품화 완료 전 손볼 부위: 미입력, 결과는 골랐지만 사진 0장", () => {
    expect(reportTodo([{ result: "작업완료", photos: 3 }, { result: "작업완료", photos: 0 }, { result: "", photos: 2 }, { result: "부품대기", photos: 0 }])).toEqual({ result: 1, photo: 2 });
  });
});
