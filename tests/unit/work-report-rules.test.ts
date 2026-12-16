import { describe, expect, it } from "vitest";
import { clearsWithMedia, fillDoneWithMedia, followSp, itemWarn, mergeEdits, mergeSource, reportCounts } from "@/modules/repair/work-report-rules";
import type { WorkReportItem } from "@/db/schema";

const item = (key: string, over: Partial<WorkReportItem> = {}): WorkReportItem => ({ key, no: 1, type: "", content: key, result: "", memo: "", media: [], ...over });

describe("작업장 결과보고서 규칙", () => {
  it("결과를 골랐는데 사진이 없을 때만 경고", () => {
    expect(itemWarn(item("a"))).toBe(false);
    expect(itemWarn(item("a", { result: "done" }))).toBe(true);
    expect(itemWarn(item("a", { result: "done", media: [{ path: "x", kind: "photo", at: "", by: "" }] }))).toBe(false);
    // 상품화 앱과 같이 사진은 작업완료만(대표 2026-12-15)
    expect(itemWarn(item("a", { result: "pending" }))).toBe(false);
    expect(itemWarn(item("a", { result: "fail" }))).toBe(false);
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
  it("원본 합치기: 저장 값 유지, 새 항목 더함, 빠진 항목은 적은 게 있을 때만 남김", () => {
    const out = mergeSource([item("a", { result: "done" }), item("old", { memo: "적음" }), item("empty")], [item("a", { content: "새 글" }), item("b", { late: true })]);
    expect(out.map((x) => x.key)).toEqual(["a", "b", "old"]);
    expect(out[0]).toMatchObject({ result: "done", content: "새 글" });
    expect(out[1].late).toBe(true);
    // 새 요청 딱지는 원본을 따라감
    expect(mergeSource([item("a", { late: true })], [item("a")])[0].late).toBeUndefined();
  });
  it("상품화 앱에서 바뀐 결과·특이사항은 우리 값도 바꾼다(대표 2026-12-11)", () => {
    const sp = (result: string, memo = "") => ({ result, memo });
    // 처음 맞춤: 우리 칸이 비었을 때만 채움
    expect(mergeSource([item("a")], [item("a", { sp: sp("done", "메모") })])[0]).toMatchObject({ result: "done", memo: "메모", spSeen: sp("done", "메모") });
    expect(mergeSource([item("a", { result: "fail" })], [item("a", { sp: sp("done") })])[0]).toMatchObject({ result: "fail", spSeen: sp("done") });
    // 지난번 본 값 그대로 → 우리 값 유지(아직 안 보낸 우리 고침)
    expect(mergeSource([item("a", { result: "fail", spSeen: sp("done") })], [item("a", { sp: sp("done") })])[0].result).toBe("fail");
    // 상품화에서 바뀜 → 그 값으로(비운 것도)
    expect(mergeSource([item("a", { result: "fail", spSeen: sp("done") })], [item("a", { sp: sp("pending") })])[0].result).toBe("pending");
    expect(mergeSource([item("a", { result: "done", spSeen: sp("done") })], [item("a", { sp: sp("") })])[0].result).toBe("");
    // 상품화 값을 모르면(짝 없음) 그대로, 저장 칸에 sp 는 남기지 않음
    const o = mergeSource([item("a", { result: "done", spSeen: sp("done") })], [item("a")])[0];
    expect(o.result).toBe("done");
    expect("sp" in o).toBe(false);
  });
});

describe("상품화 완료 뒤 못 간 것(대표 2026-12-11)", () => {
  it("특이사항은 덧붙인 부분만, 못 나누면 우리 글 전체", async () => {
    const { lateMemoSplit } = await import("@/modules/repair/work-report-rules");
    expect(lateMemoSplit("범퍼 교환", "범퍼 교환 · 클립 1개 없음")).toEqual({ sent: "범퍼 교환", extra: " · 클립 1개 없음" });
    expect(lateMemoSplit("범퍼 교환", "범퍼 판금")).toEqual({ sent: "범퍼 교환", whole: "범퍼 판금" });
    expect(lateMemoSplit("", "새 글")).toEqual({ sent: "", whole: "새 글" });
  });
  it("결과는 상품화 값, 안 보낸 우리 사진만 미전송, 짝 없는 항목은 그대로", async () => {
    const { markLate } = await import("@/modules/repair/work-report-rules");
    const items = [
      { key: "a", no: 1, type: "", content: "앞", result: "fail", memo: "같음", media: [{ path: "p1", kind: "photo" as const, at: "t", by: "u" }, { path: "p2", kind: "photo" as const, at: "t", by: "", src: "sp" as const, spId: 5 }], spDrop: [9] },
      { key: "b", no: 2, type: "", content: "뒤", result: "", memo: "x", media: [] },
    ];
    const r = markLate(items, (k) => (k === "a" ? { result: "done", memo: "같음" } : null), "T");
    expect([r.memos, r.media]).toEqual([0, 1]);
    expect(r.items[0]).toMatchObject({ result: "done", memo: "같음", spSeen: { result: "done", memo: "같음" } });
    expect(r.items[0].spLate).toBeUndefined();
    expect(r.items[0].spDrop).toBeUndefined();
    expect(r.items[0].media.map((m) => m.late)).toEqual(["T", undefined]);
    expect(r.items[1]).toBe(items[1]);
  });
});

describe("사진 있는 항목은 결과를 비우지 않음(대표 2026-12-16 123나2239)", () => {
  const ph = [{ path: "report/a.webp", kind: "photo" as const, at: "2026-12-16T00:00:00Z", by: "u1" }];
  it("상품화 앱 결과가 비어도 사진이 있으면 우리 결과 유지", () => {
    expect(followSp({ result: "done", memo: "", spSeen: { result: "done", memo: "" }, media: ph }, { result: "", memo: "" }).result).toBe("done");
    expect(followSp({ result: "done", memo: "", spSeen: { result: "done", memo: "" }, media: [] }, { result: "", memo: "" }).result).toBe("");
    expect(followSp({ result: "done", memo: "", spSeen: { result: "done", memo: "" }, media: ph }, { result: "fail", memo: "" }).result).toBe("fail");
  });
  it("결과 비우기는 사진 있는 항목만 걸림, 다른 결과로 바꾸기는 됨", () => {
    const items = [item("a", { media: ph }), item("b"), item("c", { result: "fail", media: ph })];
    const e = (key: string, result: string, orig: string) => ({ key, result, memo: "", orig: { result: orig, memo: "" } });
    expect(clearsWithMedia(items, [e("a", "", "done"), e("b", "", "done"), e("c", "fail", "done")]).map((i) => i.key)).toEqual(["a"]);
  });
  it("지난 기록: 사진 있는데 결과 빈 항목만 작업완료", () => {
    const r = fillDoneWithMedia([item("a", { no: 1, media: ph }), item("b", { no: 2 }), item("c", { no: 3, result: "pending", media: ph })], "2026-12-16T15:00:00Z");
    expect(r.fixed).toEqual(["요1"]);
    expect(r.items.map((i) => i.result)).toEqual(["done", "", "pending"]);
  });
});
