import { describe, expect, it } from "vitest";
import { itemWarn, mergeEdits, mergeSource, reportCounts } from "@/modules/repair/work-report-rules";
import type { WorkReportItem } from "@/db/schema";

const item = (key: string, over: Partial<WorkReportItem> = {}): WorkReportItem => ({ key, no: 1, type: "", content: key, result: "", memo: "", media: [], ...over });

describe("작업장 결과보고서 규칙", () => {
  it("결과를 골랐는데 사진이 없을 때만 경고", () => {
    expect(itemWarn(item("a"))).toBe(false);
    expect(itemWarn(item("a", { result: "done" }))).toBe(true);
    expect(itemWarn(item("a", { result: "done", media: [{ path: "x", kind: "photo", at: "", by: "" }] }))).toBe(false);
    expect(reportCounts([item("a", { result: "done" }), item("b")])).toMatchObject({ done: 1, none: 1, warn: 1 });
  });
  it("내가 바꾼 칸만, 그사이 남이 바꾼 칸은 겹침", () => {
    const cur = [item("a", { result: "pending" }), item("b")];
    const r = mergeEdits(
      cur,
      [
        { key: "a", result: "done", memo: "", orig: { result: "", memo: "" } }, // 남이 pending 으로 바꿈 → 겹침
        { key: "b", result: "fail", memo: "부품 없음", orig: { result: "", memo: "" } },
      ],
      "u",
      "t",
    );
    expect(r.clash).toEqual(["a"]);
    expect(r.items[0].result).toBe("pending");
    expect(r.items[1]).toMatchObject({ result: "fail", memo: "부품 없음", by: "u" });
    expect(r.changed).toBe(1);
  });
  it("원본 합치기: 저장 값 유지, 새 항목 더함, 빠진 항목도 남김", () => {
    const out = mergeSource([item("a", { result: "done" }), item("old")], [item("a", { content: "새 글" }), item("b")]);
    expect(out.map((x) => x.key)).toEqual(["a", "b", "old"]);
    expect(out[0]).toMatchObject({ result: "done", content: "새 글" });
  });
});
