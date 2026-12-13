// 다른 차 사진 찾기 판정(대표 2026-12-13): 숫자 견주기·묶음·지문
import { describe, expect, it } from "vitest";
import { digitGap, hashGap, judgePlate, normPlate, plateDigits, suspectsOf, trustedDigits, type ShotIn } from "@/modules/repair/plate-rules";

const cfg = normPlate({});
const shop = [
  { roId: "selt", digits: plateDigits("180두8049") },
  { roId: "gle", digits: plateDigits("305구2933") },
];

describe("다른 차 사진 찾기 판정", () => {
  it("처음 값: 켬·60%·5%·70%·3분·5분, 범위 밖은 잘라냄", () => {
    expect(cfg).toEqual({ on: true, det: 60, minW: 5, ocr: 70, gap: 3, bossMin: 5 });
    expect(normPlate({ on: false, det: 200, gap: 0 })).toMatchObject({ on: false, det: 99, gap: 1 });
  });

  it("숫자만 견준다: 180두8049 → 1808049, 한 글자 차이는 같은 차", () => {
    expect(plateDigits("180두8049")).toBe("1808049");
    expect(digitGap("1808049", "1808049")).toBe(0);
    expect(digitGap("1808048", "1808049")).toBe(1);
    expect(digitGap("808049", "1808049")).toBe(1);
    expect(digitGap("2792460", "1808049")).toBeGreaterThan(2);
  });

  it("믿을 만한 번호판만: 확신·크기·6자리", () => {
    expect(trustedDigits({ plate: "1808049", det: 0.84, ocr: 0.83, w: 0.13 }, cfg)).toBe("1808049");
    expect(trustedDigits({ plate: "1808049", det: 0.5, ocr: 0.9, w: 0.2 }, cfg)).toBeNull();
    expect(trustedDigits({ plate: "1808049", det: 0.9, ocr: 0.9, w: 0.03 }, cfg)).toBeNull();
    expect(trustedDigits({ plate: "1808049", det: 0.9, ocr: 0.6, w: 0.2 }, cfg)).toBeNull();
    expect(trustedDigits({ plate: "18049", det: 0.9, ocr: 0.9, w: 0.2 }, cfg)).toBeNull();
    expect(trustedDigits({ plate: "", det: null, ocr: null, w: null }, cfg)).toBeNull();
  });

  it("이 차·다른 차·판단 안 함", () => {
    const mine = plateDigits("279소2460");
    expect(judgePlate("2792460", mine, shop)).toEqual({ kind: "mine" });
    expect(judgePlate("2792461", mine, shop)).toEqual({ kind: "mine" });
    expect(judgePlate("1808049", mine, shop)).toEqual({ kind: "other", roId: "selt" });
    expect(judgePlate("1808048", mine, shop)).toEqual({ kind: "other", roId: "selt" });
    // 공장 안 어느 차와도 안 맞음(지나가는 차)
    expect(judgePlate("5551234", mine, shop)).toBeNull();
    // 두 차와 비슷하면 판단 안 함
    expect(judgePlate("1808049", mine, [...shop, { roId: "x", digits: "1808040" }])).toBeNull();
    // 이 차와도 두 글자 차이면 판단 안 함
    expect(judgePlate("2792500", mine, [{ roId: "y", digits: "2792509" }])).toBeNull();
    expect(judgePlate(null, mine, shop)).toBeNull();
  });

  it("묶음: 한 장이 다른 차면 같은 사람이 이어 찍은 묶음 전체, 섞인 묶음은 그 사진만, '맞음'은 뺌", () => {
    const m = 60_000;
    const other = { kind: "other" as const, roId: "selt" };
    const shots: ShotIn[] = [
      { path: "a1", who: "kim", at: 0, verdict: other },
      { path: "a2", who: "kim", at: 1 * m, verdict: null },
      { path: "a3", who: "kim", at: 3 * m, verdict: null },
      // 4분 끊김 → 다른 묶음
      { path: "b1", who: "kim", at: 8 * m, verdict: null },
      // 다른 사람
      { path: "c1", who: "lee", at: 1 * m, verdict: null },
    ];
    expect(suspectsOf(shots, 3).map((s) => [s.path, s.why])).toEqual([
      ["a1", "plate"],
      ["a2", "burst"],
      ["a3", "burst"],
    ]);
    const mixed: ShotIn[] = [...shots.slice(0, 3), { path: "a4", who: "kim", at: 2 * m, verdict: { kind: "mine" } }];
    expect(suspectsOf(mixed, 3).map((s) => s.path)).toEqual(["a1"]);
    expect(suspectsOf(shots.map((s) => (s.path === "a2" ? { ...s, ok: true } : s)), 3).map((s) => s.path)).toEqual(["a1", "a3"]);
  });

  it("사진 지문 차이", () => {
    expect(hashGap("f0e0c27878cde965", "f0e0c27878cde965")).toBe(0);
    expect(hashGap("0000000000000000", "0000000000000003")).toBe(2);
  });
});
