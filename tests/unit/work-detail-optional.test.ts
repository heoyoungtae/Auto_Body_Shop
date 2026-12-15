import { describe, expect, it } from "vitest";
import { finishIssues, PROCESSES } from "@/modules/repair/work-rules";

// 조색·건조 기록은 선택(대표 2026-12-02). 건조 값은 적었을 때만 범위를 본다
describe("공정 끝 기록 칸", () => {
  const color = [...PROCESSES.color.checks];
  const dry = [...PROCESSES.dry.checks];
  it("조색은 컬러 코드·배합 번호 없이도 끝난다", () => {
    expect(finishIssues("color", { checks: color, photos: 1, detail: {} })).toEqual([]);
  });
  it("건조는 온도·시간 없이도 끝난다", () => {
    expect(finishIssues("dry", { checks: dry, photos: 0, detail: {} })).toEqual([]);
    expect(finishIssues("dry", { checks: dry, photos: 0, detail: { tempC: "60" } })).toEqual([]);
  });
  it("건조 값을 적으면 범위를 본다", () => {
    expect(finishIssues("dry", { checks: dry, photos: 0, detail: { tempC: "200", minutes: "0" } })).toEqual(["건조: 온도는 0~150℃로 적어 주세요", "건조: 시간은 1~1,440분으로 적어 주세요"]);
    expect(finishIssues("dry", { checks: dry, photos: 0, detail: { tempC: "abc" } })).toHaveLength(1);
  });
  // 판금 용접 방식도 선택(대표 2026-12-15): 태블릿·휴대폰·작업 보드엔 적을 칸이 없다
  it("판금은 용접 방식 없이도 끝난다", () => {
    expect(finishIssues("sheet", { checks: [...PROCESSES.sheet.checks], photos: 1, detail: {} })).toEqual([]);
  });
});
