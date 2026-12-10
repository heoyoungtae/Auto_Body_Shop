import { describe, expect, it } from "vitest";
import { cleanNoRepairConfig, DEFAULT_NO_REPAIR_CONFIG, noRepairBlock, partsToReturn, resultMemo, roStatusText } from "@/modules/repair/no-repair-rules";

describe("수리 없이 출고 규칙", () => {
  it("출고 전이면 언제든, 출고 대기·출고·취소·이미 한 건은 막는다", () => {
    for (const s of ["intake", "checked", "estimating", "working", "inspecting"]) expect(noRepairBlock(s, null)).toBeNull();
    expect(noRepairBlock("ready", null)).toMatch(/출고 화면/);
    expect(noRepairBlock("delivered", null)).toMatch(/출고/);
    expect(noRepairBlock("cancelled", null)).toMatch(/취소/);
    expect(noRepairBlock("cancelled", { reason: "x" })).toMatch(/이미/);
  });
  it("설정 값 다듬기: 빈 목록이면 처음 값, 날수 범위", () => {
    expect(cleanNoRepairConfig(null)).toEqual(DEFAULT_NO_REPAIR_CONFIG);
    expect(cleanNoRepairConfig({ reasons: [" a ", "a", ""], recentDays: 500 })).toEqual({ reasons: ["a"], recentDays: 30 });
    expect(cleanNoRepairConfig({ reasons: [], recentDays: 0 }).recentDays).toBe(0);
  });
  it("되돌릴 부품: 품목별 순 사용량과 그때 단가", () => {
    expect(partsToReturn([{ itemId: "a", qty: -2, amountWon: -20000 }, { itemId: "a", qty: 1, amountWon: 10000 }, { itemId: "b", qty: -1, amountWon: -5000 }, { itemId: "b", qty: 1, amountWon: 5000 }])).toEqual([{ itemId: "a", qty: 1, unitWon: 10000 }]);
  });
  it("상태 이름·결과보고서 글", () => {
    expect(roStatusText("cancelled", { reason: "x" }, { cancelled: "취소" })).toBe("수리 없이 출고");
    expect(roStatusText("cancelled", null, { cancelled: "취소" })).toBe("취소");
    expect(resultMemo("부품비 과다")).toContain("부품비 과다");
  });
});
