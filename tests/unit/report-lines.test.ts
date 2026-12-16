import { describe, expect, it } from "vitest";
import { reportLines, techbayItems } from "@/modules/repair/work-report";

const line = (no: number, text: string, over: Record<string, unknown> = {}) => ({ no, type: "", text, read: text, skip: false, method: null, items: [], ...over });

describe("결과보고서 요청 줄(대표 2026-12-16 '요3이 없는가')", () => {
  it("입고 뒤 새 요청은 기타 요구로 남아 있어도 '새 요청'으로 올리고, 그 밖의 기타 요구·빠진 요청은 뺀다", () => {
    const checked = { lines: [line(1, "도어 도색", { ext: "h1" }), line(2, "세차", { skip: true }), line(3, "가니쉬 교체", { ext: "h3", skip: true }), line(4, "빠짐", { ext: "h4", gone: "T" })] };
    const payload = { added: [{ content: "가니쉬 교체", hashId: "h3" }], live: { report: { items: [{ hashId: "h3", content: "가니쉬 교체", result: "completed", memo: "" }] } } };
    expect(reportLines({ checked, payload }).map((l) => l.no)).toEqual([1, 3]);
    const items = techbayItems({ checked, payload });
    expect(items.map((i) => i.key)).toEqual(["req:1", "req:3"]);
    expect(items[1]).toMatchObject({ late: true, result: "done" });
    expect(items[0].late).toBeUndefined();
    // added 기록이 없으면 예전처럼
    expect(reportLines({ checked }).map((l) => l.no)).toEqual([1]);
  });
});
