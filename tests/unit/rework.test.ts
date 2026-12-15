// 보증 재작업(대표 2026-12-07 테크베이 재접수): 메모 낱말·지난 수리 건·보증 0원 줄·관제 차 고르기
import { describe, expect, it } from "vitest";
import { cleanReworkConfig, DEFAULT_REWORK_CONFIG, fromWarranty, hintText, memoHits, priorInWarranty, reworkFromForm, reworkIssues, toWarranty, warrantyLoss } from "@/modules/repair/rework-rules";
import { estimateIssues } from "@/modules/repair/estimate-rules";
import { pickRscCar } from "@/modules/partner/rsc-follow-rules";

describe("재접수 알아보기", () => {
  it("메모 낱말(띄어쓰기 무시, 영문은 낱말 단위)", () => {
    const w = DEFAULT_REWORK_CONFIG.words;
    expect(memoHits('"재접수건"', w)).toEqual(["재접수"]);
    expect(memoHits("재 작업 부탁", w)).toEqual(["재작업"]);
    expect(memoHits("A/S 요청", w)).toEqual(["A/S"]);
    expect(memoHits("AS 건", w)).toContain("AS");
    expect(memoHits("CASE 확인", w)).toEqual([]);
    expect(memoHits("12/04 (금) 까지 필히 반납 부탁드립니다", w)).toEqual([]);
    expect(memoHits(null, w)).toEqual([]);
  });

  it("보증 기간 안에 출고했거나 아직 출고 전인 지난 수리 건만", () => {
    const rows = [
      { id: "a", docNo: "RO-1", status: "delivered", inOn: "2026-12-03", deliveredOn: "2026-12-07", warrantyUntil: "2027-12-07" },
      { id: "b", docNo: "RO-0", status: "delivered", inOn: "2025-01-03", deliveredOn: "2025-01-07", warrantyUntil: "2026-01-07" },
      { id: "c", docNo: "RO-2", status: "cancelled", inOn: "2026-12-05", deliveredOn: null, warrantyUntil: null },
      { id: "d", docNo: "RO-3", status: "working", inOn: "2026-12-06", deliveredOn: null, warrantyUntil: null },
    ];
    expect(priorInWarranty(rows, "2026-12-07").map((r) => r.id)).toEqual(["d", "a"]);
    expect(hintText({ words: ["재접수"], prior: priorInWarranty(rows, "2026-12-07") })).toBe("지난 수리 RO-1(2026-12-07 출고, 보증 2027-12-07까지) · 메모 '재접수'");
  });

  it("설정값 정리", () => {
    expect(cleanReworkConfig(null)).toEqual(DEFAULT_REWORK_CONFIG);
    expect(cleanReworkConfig({ on: false, words: [" 재접수 ", "재접수", ""], defects: ["색 차이"] })).toEqual({ on: false, words: ["재접수"], defects: ["색 차이"], defectWords: DEFAULT_REWORK_CONFIG.defectWords, nc: true, ncMemo: true, ncDueDays: 7 });
    expect(cleanReworkConfig({ nc: false, ncMemo: false, ncDueDays: 99 })).toMatchObject({ nc: false, ncMemo: false, ncDueDays: 7 });
  });

  it("입력 검사·폼 값", () => {
    expect(reworkIssues({ mode: "all", via: "", reason: "" })).toEqual([]);
    expect(reworkIssues({ mode: "x", via: "fax", reason: "" })).toHaveLength(2);
    const f = new Map([["rw_mode", "part"], ["rw_prior", " p1 "], ["rw_reason", "색 차이"], ["rw_via", "kakao"], ["rw_from", "김과장"]]);
    expect(reworkFromForm(f)).toEqual({ mode: "part", priorRoId: "p1", reason: "색 차이", via: "kakao", from: "김과장", badReqs: [], defectGuess: null });
  });
});

describe("보증 0원 줄", () => {
  it("공임 줄은 공임, 부품 줄은 단가를 원래 금액으로 남기고 0원", () => {
    const labor = toWarranty({ category: "paint", qty: 1, unitWon: 0, laborWon: 100_000 });
    expect(labor).toMatchObject({ laborWon: 0, unitWon: 0, warrantyWon: 100_000 });
    expect(fromWarranty(labor)).toMatchObject({ laborWon: 100_000, warrantyWon: null });
    const part = toWarranty({ category: "part", qty: 2, unitWon: 30_000, laborWon: 0 });
    expect(part).toMatchObject({ unitWon: 0, warrantyWon: 30_000 });
    expect(fromWarranty(part)).toMatchObject({ unitWon: 30_000, warrantyWon: null });
    expect(toWarranty(labor).warrantyWon).toBe(100_000);
    expect(warrantyLoss([labor, part, { category: "etc", qty: 1, warrantyWon: null }])).toBe(160_000);
  });

  it("0원은 보증 줄만 허용(1원 같은 우회가 필요 없게)", () => {
    const v = { registeredOn: null, mileage: 1000 };
    const zero = { category: "paint", name: "본넷 도장", partCode: null, unitWon: 0, qty: 1, laborWon: 0 };
    expect(estimateIssues([zero], v).map((i) => i.msg).join()).toContain("0원");
    expect(estimateIssues([{ ...zero, warrantyWon: 100_000 }], v)).toEqual([]);
  });
});

describe("관제 차 고르기(같은 번호판 재접수)", () => {
  const at = (s: string) => new Date(s);
  const oldCar = { id: 1, createdAt: at("2026-12-03T07:49:00Z") };
  const newCar = { id: 2, createdAt: at("2026-12-07T04:30:00Z") };
  it("앞 수리 건은 출고 뒤 새로 생긴 관제 차를 따라가지 않는다", () => {
    const oldRo = at("2026-12-03T07:40:00Z");
    const newRo = at("2026-12-07T05:00:00Z");
    expect(pickRscCar([newCar, oldCar], oldRo, [oldRo, newRo])?.id).toBe(1);
    expect(pickRscCar([newCar, oldCar], newRo, [oldRo, newRo])?.id).toBe(2);
  });
  it("재접수 건인데 관제에 새 차가 아직 없으면 앞 건 관제 차를 따라가지 않는다", () => {
    const oldRo = at("2026-12-03T07:40:00Z");
    const newRo = at("2026-12-07T05:00:00Z");
    expect(pickRscCar([oldCar], newRo, [oldRo, newRo])).toBeNull();
    expect(pickRscCar([oldCar], oldRo, [oldRo, newRo])?.id).toBe(1);
  });
  it("뒤 수리 건이 없으면 예전처럼 가장 새것", () => {
    expect(pickRscCar([newCar, oldCar], at("2026-12-03T07:40:00Z"))?.id).toBe(2);
    expect(pickRscCar([{ id: 3, createdAt: at("2026-10-01T00:00:00Z") }], at("2026-12-03T00:00:00Z"))).toBeNull();
    expect(pickRscCar([{ id: 4, createdAt: null }], at("2026-12-03T00:00:00Z"))?.id).toBe(4);
  });
});
