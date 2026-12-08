// 박힌 기준 설정으로(대표 2026-12-09 "옮긴다"): 작은 부품 낱말·관제 작업 대응·보고서 기준
import { describe, expect, it } from "vitest";
import { cleanSmall, lineKey, rscProc, SMALL_WORDS } from "@/modules/repair/parts-task";
import { DEFAULT_REPORT_BASIS, leadBins, normReportBasis } from "@/modules/report/report-basis";

describe("작은 부품 낱말", () => {
  it("처음 값은 예전과 같게 나눈다", () => {
    expect(lineKey({ name: "도어 캐치 탈부착" }, "l_f_door")).toBe("l_f_door:catch");
    expect(lineKey({ name: "가니시" }, null)).toBe("-:garnish");
    expect(lineKey({ name: "앞범퍼 도장" }, null)).toBe("f_bumper");
  });
  it("설정 낱말을 쓴다(비우면 찾지 않음)", () => {
    const s = cleanSmall({ ...SMALL_WORDS, catch: [], molding: ["몰딩", "웨더스트립"] });
    expect(lineKey({ name: "도어캐치" }, "l_f_door", s)).toBe("l_f_door");
    expect(lineKey({ name: "웨더 스트립" }, "l_f_door", s)).toBe("l_f_door:molding");
  });
});

describe("관제 작업 → 우리 작업", () => {
  it("설정 표가 없거나 처음 값을 포함하면 처음 값", () => {
    expect(rscProc("샌딩")).toBe("putty");
    expect(rscProc("조색/도장", { "조색/도장": ["color", "mask", "paint", "dry"] })).toBe("paint");
    expect(rscProc("부품", { 부품: [] })).toBe("parts");
  });
  it("다른 공정만 고르면 그 공정, 모르는 이름도 표로", () => {
    expect(rscProc("샌딩", { 샌딩: ["sheet"] })).toBe("sheet");
    expect(rscProc("광택", { 광택: ["paint"] })).toBe("paint");
    expect(rscProc("세차")).toBeUndefined();
  });
});

describe("보고서 기준", () => {
  it("처음 값 구간은 예전과 같다", () => {
    expect(leadBins(DEFAULT_REPORT_BASIS.leadDays).map(([, l]) => l)).toEqual(["1일 안", "1~2일", "2~3일", "3~5일", "5~7일", "7일 넘게"]);
  });
  it("빠진 방법은 기타로, 한 방법은 앞 묶음 하나에만", () => {
    const b = normReportBasis({ groups: [{ name: "교환", methods: ["replace", "paint"] }, { name: "도장", methods: ["paint"] }], topParts: 99, leadDays: [3, 1, 3] });
    expect(b.groups.map((g) => g.name)).toEqual(["교환", "기타"]);
    expect(b.groups[1].methods).toEqual(["partial", "detach", "outsource", "none"]);
    expect(b.topParts).toBe(12);
    expect(b.leadDays).toEqual([1, 3]);
  });
});
