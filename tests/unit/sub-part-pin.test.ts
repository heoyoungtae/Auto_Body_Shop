// 차 그림 번호: 세부 부위에만 하는 작업은 번호 조각에서 빼고 작은 점으로(대표 2026-12-21 50도8376 '조수석 뒷도어 캐치/트림 탈부착'),
// 고른 부위 강조 진하기 설정 값(look.hi)
import { describe, expect, it } from "vitest";
import { subsByDamage } from "@/modules/repair/detach-subs";
import { DEFAULT_LOOK, normLook } from "@/modules/repair/method-reg";
import { pinSubsOf, pinWorks } from "@/app/repairs/damage-map";

const d = { id: "d2", part: "r_r_door", subPart: null, method: "paint", paintScope: "full", withDetach: true, works: ["detach", "paint"] };
const L = (category: string, laborCode: string, name: string) => ({ damageId: "d2", category, laborCode, name });

describe("세부 부위 작업 작은 점", () => {
  it("캐치/트림 탈부착 + 뒷도어 도장 → 번호는 도장, 점은 탈부착", () => {
    const subs = pinSubsOf(subsByDamage([d], [L("detach", "SET-catch-trim", "조수석 뒷도어 캐치/트림 탈부착"), L("paint", "PNT-door", "조수석 뒷도어 도장")]));
    expect(pinWorks(d, subs.d2)).toEqual({ main: ["paint"], bit: ["detach"] });
  });
  it("뒷도어 자체 탈부착 줄이 있으면 번호에 그대로", () => {
    const subs = pinSubsOf(subsByDamage([d], [L("detach", "RI-door", "조수석 뒷도어 탈부착"), L("paint", "PNT-door", "조수석 뒷도어 도장")]));
    expect(pinWorks(d, subs.d2)).toEqual({ main: ["detach", "paint"], bit: [] });
  });
  it("세부 부위 줄만 있는 번호는 지금처럼 모두 번호에", () => {
    const only = { ...d, works: ["detach"] };
    const subs = pinSubsOf(subsByDamage([only], [L("detach", "SET-catch-trim", "조수석 뒷도어 캐치/트림 탈부착")]));
    expect(pinWorks(only, subs.d2)).toEqual({ main: ["detach"], bit: [] });
  });
  it("세부 부위 정보가 없으면 그대로", () => {
    expect(pinWorks(d, undefined)).toEqual({ main: ["detach", "paint"], bit: [] });
  });
});

describe("고른 부위 강조 진하기", () => {
  it("처음 값 30, 10~100 사이로", () => {
    expect(DEFAULT_LOOK.hi).toBe(30);
    expect(normLook({}).hi).toBe(30);
    expect(normLook({ hi: "45" }).hi).toBe(45);
    expect(normLook({ hi: 3 }).hi).toBe(10);
    expect(normLook({ hi: 300 }).hi).toBe(100);
    expect(normLook({ hi: "" }).hi).toBe(30);
  });
});
