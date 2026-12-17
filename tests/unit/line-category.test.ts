// 견적 항목 구분 8가지(대표 2026-12-02): 도색·판금·복원·범퍼 오버홀·탈부착·부분도색·부품·기타
import { describe, expect, it } from "vitest";
import { buildLines, LINE_CATEGORIES, normCategory } from "@/modules/repair/estimate-rules";
import { catOf, defaultLaborTable, LABOR_CATS, normLaborCat } from "@/modules/repair/labor";
import { buildSteps, workKind } from "@/modules/repair/work-rules";
import { categoryOf } from "@/modules/repair/aos-estimate";
import { tradeAmounts } from "@/modules/money/trade-statement";

const t = defaultLaborTable();
const cats = (ls: { laborCode: string | null; category: string }[]) => Object.fromEntries(ls.map((l) => [l.laborCode ?? "part", l.category]));

describe("항목 구분 8가지", () => {
  it("이름과 순서는 대표가 정한 대로, 예전 '외주'는 기타", () => {
    expect(Object.values(LINE_CATEGORIES)).toEqual(["도장", "판금", "복원", "범퍼 오버홀", "탈부착", "부분 도장", "부품", "기타"]);
    expect(LABOR_CATS).toEqual(["paint", "sheet", "restore", "bumper", "detach", "spot", "etc"]);
    expect(normCategory("outsource")).toBe("etc");
    expect(normLaborCat("outsource")).toBe("etc");
    expect(normCategory("spot")).toBe("spot");
  });

  it("공임 기준표 코드 → 구분", () => {
    expect(catOf("PNT-door", "price")).toBe("paint");
    expect(catOf("MAT-door", "price")).toBe("paint");
    expect(catOf("SPOT", "price")).toBe("spot");
    expect(catOf("TOUCH", "price")).toBe("spot");
    expect(catOf("PNT-molding", "price")).toBe("spot");
    expect(catOf("SHT-door", "hours")).toBe("sheet");
    expect(catOf("SHT-wheel", "hours")).toBe("restore");
    expect(catOf("RST-headlamp", "price")).toBe("restore");
    expect(catOf("RI-bumper", "hours")).toBe("detach");
    expect(catOf("OUT-DIAG", "price")).toBe("etc");
    expect(catOf("CAL", "price")).toBe("etc");
  });

  it("진단 → 견적 줄: 한판 도색·부분도색·작은 부품·범퍼 오버홀·휠 복원·외주는 기타", () => {
    const base = { sizeCm: 10, calibrate: false };
    // 도어 판금 + 한판 도장 → 판금·도색
    expect(cats(buildLines([{ id: "d", part: "l_f_door", method: "partial", ...base }], t, "solid", "general"))).toEqual({ "SHT-door": "sheet", "PNT-door": "paint", "MAT-door": "paint", "SET-catch-trim-mirror": "detach" });
    // 도어 부분 도장 → 판금·부분도색
    expect(cats(buildLines([{ id: "d", part: "l_f_door", method: "partial", paintScope: "part", ...base }], t, "solid", "general"))).toEqual({ "SHT-door": "sheet", "PNT-door": "spot", "MAT-door": "spot", "SET-catch-trim-mirror": "detach" });
    // 범퍼 판금 + 한판 도장(+탈부착) → 모두 범퍼 오버홀
    expect(cats(buildLines([{ id: "b", part: "f_bumper", method: "partial", withDetach: true, ...base }], t, "solid", "general"))).toEqual({ "SHT-bumper": "bumper", "PNT-bumper": "bumper", "MAT-bumper": "bumper", "RI-bumper": "bumper" });
    // 범퍼 부분 도장은 오버홀 아님
    expect(cats(buildLines([{ id: "b", part: "f_bumper", method: "partial", paintScope: "part", ...base }], t, "solid", "general"))).toEqual({ "SHT-bumper": "sheet", "PNT-bumper": "spot", "MAT-bumper": "spot" });
    // 범퍼 도장만(판금 없음) → 도색, 범퍼 탈부착만 → 탈부착
    expect(cats(buildLines([{ id: "b", part: "f_bumper", method: "paint", ...base }], t, "solid", "general"))).toEqual({ "PNT-bumper": "paint", "MAT-bumper": "paint" });
    expect(cats(buildLines([{ id: "b", part: "f_bumper", method: "detach", ...base }], t, "solid", "general"))).toEqual({ "RI-bumper": "detach" });
    // 작은 부품(가니시) 도장 → 부분도색 + 탈부착
    expect(cats(buildLines([{ id: "g", part: "trunk", subPart: "트렁크 가니시", method: "paint", ...base }], t, "solid", "general"))).toEqual({ "PNT-molding": "spot", "RI-molding": "detach" });
    // 휠 판금 → 복원
    expect(cats(buildLines([{ id: "w", part: "l_f_wheel", method: "partial", ...base }], t, "solid", "general"))).toEqual({ "SHT-wheel": "restore" });
    // 외주 진단 → 기타
    expect(cats(buildLines([{ id: "o", part: "l_f_door", method: "outsource", ...base }], t, "solid", "general"))).toEqual({ "OUT-DIAG": "etc" });
    // 교환 → 탈부착·부품·도색
    expect(cats(buildLines([{ id: "r", part: "hood", method: "replace", ...base }], t, "solid", "general"))).toEqual({ "RR-hood": "detach", part: "part", "PNT-hood": "paint", "MAT-hood": "paint" });
  });

  it("공정: 범퍼 오버홀은 코드로 판금·도장·탈부착, 복원 판금은 판금, 기타 외주 줄은 외주", () => {
    expect(workKind({ category: "bumper", laborCode: "SHT-bumper", name: "" })).toBe("sheet");
    expect(workKind({ category: "bumper", laborCode: "PNT-bumper", name: "" })).toBe("paint");
    expect(workKind({ category: "bumper", laborCode: "RI-bumper", name: "" })).toBe("detach");
    expect(workKind({ category: "spot", laborCode: "SPOT-door", name: "" })).toBe("paint");
    expect(workKind({ category: "restore", laborCode: "SHT-wheel", name: "" })).toBe("sheet");
    expect(workKind({ category: "etc", laborCode: "OUT-DIAG", name: "프레임 계측" })).toBe("outsource");
    expect(workKind({ category: "etc", laborCode: null, name: "휠 수리 외주" })).toBe("outsource");
    expect(workKind({ category: "etc", laborCode: "CAL", name: "센서·카메라 보정" })).toBe("calibrate");
    expect(workKind({ category: "outsource", laborCode: null, name: "x" })).toBe("outsource");
    // 구분이 범퍼 오버홀·기타여도 이름이 '탈부착'이거나 RI-·RR- 코드면 탈부착(대표 2026-12-07)
    expect(workKind({ category: "bumper", laborCode: null, name: "앞범퍼 탈부착" })).toBe("detach");
    expect(workKind({ category: "etc", laborCode: null, name: "앞범퍼 탈부착" })).toBe("detach");
    expect(workKind({ category: "etc", laborCode: "RR-grille", name: "그릴" })).toBe("detach");
    expect(workKind({ category: "part", laborCode: null, name: "앞범퍼 탈착 브래킷" })).toBe("part");
    const steps = buildSteps([
      { id: "1", category: "bumper", laborCode: "SHT-bumper", laborMinutes: 90, name: "앞범퍼 판금" },
      { id: "2", category: "bumper", laborCode: "PNT-bumper", laborMinutes: 0, name: "앞범퍼 도장" },
      { id: "3", category: "spot", laborCode: "SPOT-door", laborMinutes: 0, name: "도어 부분 도장" },
    ]);
    expect(steps.map((s) => s.process)).toEqual(expect.arrayContaining(["sheet", "putty", "mask", "paint", "assemble"]));
    expect(steps.find((s) => s.process === "paint")!.lineIds).toEqual(["2", "3"]);
  });

  it("AOS 작업 글자 → 구분", () => {
    expect(categoryOf("부분도장")).toBe("spot");
    expect(categoryOf("도장")).toBe("paint");
    expect(categoryOf("오버홀", "프론트 범퍼")).toBe("bumper");
    expect(categoryOf("오버홀", "도어")).toBe("sheet");
    expect(categoryOf("복원")).toBe("restore");
    expect(categoryOf("탈부착")).toBe("detach");
  });

  it("거래명세서 항목별 금액: 구분별로 더하고 부품·기타는 한 칸, 합계 = 공급가액", () => {
    const snap = {
      lines: [
        { category: "bumper", qty: 1, unitWon: 0, laborWon: 30_000 },
        { category: "bumper", qty: 1, unitWon: 0, laborWon: 100_000 },
        { category: "spot", qty: 1, unitWon: 0, laborWon: 50_000 },
        { category: "detach", qty: 1, unitWon: 0, laborWon: 30_000 },
        { category: "part", qty: 2, unitWon: 5_000, laborWon: 0 },
        { category: "outsource", qty: 1, unitWon: 0, laborWon: 20_000 },
      ],
    };
    expect(tradeAmounts(snap, 240_000)).toEqual({ paint: 0, sheet: 0, restore: 0, bumper: 130_000, detach: 30_000, spot: 50_000, other: 30_000 });
    // 줄 합이 공급가액과 다르면 차이는 부품(또는 기타)
    expect(tradeAmounts({ lines: [{ category: "paint", qty: 1, unitWon: 0, laborWon: 100_000 }] }, 110_000)).toMatchObject({ paint: 100_000, other: 10_000 });
    expect(tradeAmounts(null, 50_000)).toMatchObject({ other: 50_000 });
  });
});
