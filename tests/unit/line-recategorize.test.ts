// 기존 견적 줄 항목 구분 다시 분류(대표 2026-12-03): 규칙 제안·정비명세서 내역 줄 맞추기
import { describe, expect, it } from "vitest";
import { matchSnapshotLines, ruleCategory } from "@/modules/repair/line-recategorize";

const L = (category: string, laborCode: string | null, name: string) => ({ category, laborCode, name });

describe("규칙 제안", () => {
  it("코드로: 부분도색·복원·탈부착·판금·도색·기타", () => {
    expect(ruleCategory(L("paint", "SPOT-bumper", "앞범퍼 부분 도장"))).toBe("spot");
    expect(ruleCategory(L("paint", "PNT-molding", "가니시 도장"))).toBe("spot");
    expect(ruleCategory(L("sheet", "SHT-wheel", "휠 판금"))).toBe("restore");
    expect(ruleCategory(L("etc", "RI-bumper", "앞범퍼 탈부착·재조립"))).toBe("detach");
    expect(ruleCategory(L("paint", "SHT-door:dent", "앞도어 판금"))).toBe("sheet");
    expect(ruleCategory(L("etc", "PNT-door", "앞도어 도장"))).toBe("paint");
    expect(ruleCategory(L("detach", "OUT-DIAG", "외주 진단"))).toBe("etc");
  });

  it("진단으로: 부분 도장 범위·작은 부품·범퍼 오버홀", () => {
    const partDoor = { part: "front_left_door", method: "paint", paintScope: "part" };
    expect(ruleCategory(L("paint", "PNT-door", "앞도어 도장"), partDoor)).toBe("spot");
    expect(ruleCategory(L("paint", "MAT-door", "앞도어 도장 재료비"), partDoor)).toBe("spot");
    expect(ruleCategory(L("paint", "PNT-door", "휀다 가니시 도장"), { part: "front_left_fender", subPart: "가니시", method: "paint", paintScope: "full" })).toBe("spot");
    const ovh = { part: "front_bumper", method: "partial", paintScope: "full" };
    expect(ruleCategory(L("sheet", "SHT-bumper:scratch", "앞범퍼 판금"), ovh)).toBe("bumper");
    expect(ruleCategory(L("paint", "PNT-bumper", "앞범퍼 도장"), ovh)).toBe("bumper");
    expect(ruleCategory(L("detach", "RI-bumper", "앞범퍼 탈부착·재조립"), ovh)).toBe("bumper");
    // 도장만 한 범퍼는 오버홀이 아님
    expect(ruleCategory(L("bumper", "PNT-bumper", "앞범퍼 도장"), { ...ovh, method: "paint" })).toBe("paint");
  });

  it("손으로 적은 줄은 이름으로, 모르면 그대로, 부품은 늘 부품", () => {
    expect(ruleCategory(L("paint", null, "조 앞 범퍼 측면 긁힘 - 부분도색"))).toBe("spot");
    expect(ruleCategory(L("etc", null, "조수석 앞 범퍼 상단(도색) 유격 - 재조립"))).toBe("detach");
    expect(ruleCategory(L("etc", null, "헤드램프 복원"))).toBe("restore");
    expect(ruleCategory(L("paint", null, "운전석 뒤 쿼터패널 - 한판도색"))).toBe("paint");
    expect(ruleCategory(L("sheet", null, "뒤 도어 - 판금"))).toBe("sheet");
    expect(ruleCategory(L("etc", null, "실내 청소"))).toBe("etc");
    expect(ruleCategory(L("outsource", null, "무엇"))).toBe("etc");
    expect(ruleCategory(L("part", null, "뒤범퍼 은색 트림 부품"))).toBe("part");
  });

  it("'오버홀'은 범퍼와 함께일 때만 범퍼 오버홀(대표 2026-12-17)", () => {
    expect(ruleCategory(L("etc", null, "앞범퍼 오버홀"))).toBe("bumper");
    expect(ruleCategory(L("etc", null, "뒷 범퍼 오버홀"))).toBe("bumper");
    expect(ruleCategory(L("etc", null, "사이드미러 오버홀"))).toBe("etc");
  });
});

describe("정비명세서 내역 줄 맞추기", () => {
  const ap = [{ id: "a", name: "도장" }, { id: "b", name: "판금" }, { id: "c", name: "도장" }];
  it("순서·이름이 같으면 순서대로", () => expect(matchSnapshotLines([{ name: "도장" }, { name: "판금" }, { name: "도장" }], ap)).toEqual(["a", "b", "c"]));
  it("다르면 이름으로, 같은 이름은 한 번씩, 없으면 null", () => expect(matchSnapshotLines([{ name: "판금" }, { name: "도장" }, { name: "도장" }, { name: "없음" }], ap)).toEqual(["b", "a", "c", null]));
});
