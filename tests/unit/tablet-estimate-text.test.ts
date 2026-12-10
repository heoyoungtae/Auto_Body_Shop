import { describe, expect, it } from "vitest";
import { workText } from "@/modules/repair/tablet-estimate";
import { DEFAULT_GRADE } from "@/modules/repair/sheet-grade-rules";

describe("작업자 견적 항목 줄 글(시안 8번)", () => {
  const t = (name: string, category: string, laborCode: string | null, partCode: string | null = null, d?: { paintScope?: string | null; sheetGrade?: string | null }) => workText({ name, category, laborCode, partCode }, d, DEFAULT_GRADE);
  it("부품·도장·판금", () => {
    expect(t("뒷범퍼 커버", "part", null, "A")).toBe("뒷범퍼 커버 교환 · 부품 코드 A(신품)");
    expect(t("뒷범퍼 도장", "paint", "PNT-bumper", null, { paintScope: "full" })).toBe("뒷범퍼 도장(한판)");
    expect(t("뒷범퍼 도장", "spot", "SPOT-bumper")).toBe("뒷범퍼 도장(부분)");
    expect(t("뒤펜더 판금", "sheet", "SHT-quarter:dent", null, { sheetGrade: "light" })).toBe("뒤펜더 판금(경)");
    expect(t("외캐치 탈부착", "detach", "RI-molding")).toBe("외캐치 탈부착");
    expect(t("뒷범퍼 탈부착(교환)", "detach", "RI-bumper")).toBe("뒷범퍼 탈부착");
    expect(t("뒤펜더 판금", "sheet", "SHT-quarter:dent")).toBe("뒤펜더 판금(경)");
  });
});
